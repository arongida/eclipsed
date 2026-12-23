import { scores, type GameState, type Player } from '@eclipsed/rules';
import type { GameStore, PlayerContact } from '../store.js';
import type { DiscordChannel, EmailChannel, PushChannel } from './channels.js';

export type GameEvent =
  /** It is now `playerId`'s turn. */
  | { kind: 'turn'; game: GameState; playerId: string; online: ReadonlySet<string> }
  | { kind: 'gameOver'; game: GameState; online: ReadonlySet<string> }
  /** These players can't pay upkeep and the round is waiting for them. */
  | { kind: 'upkeep'; game: GameState; playerIds: string[]; online: ReadonlySet<string> }
  /** These players' battles need a decision, and the round is waiting for them. */
  | { kind: 'battle'; game: GameState; playerIds: string[]; online: ReadonlySet<string> }
  | { kind: 'diplomacy'; game: GameState; from: string; to: string; online: ReadonlySet<string> };

export interface Notifier {
  /** Never throws: a failed notification must not break the game. */
  notify(event: GameEvent): Promise<void>;
}

export interface NotifierOptions {
  store: GameStore;
  publicUrl: string;
  discord?: DiscordChannel;
  email?: EmailChannel;
  push?: PushChannel;
  log?: (message: string) => void;
}

/**
 * Sends "your turn" and "game over" messages.
 * - Discord: posted in the game's channel (if the host set a webhook), always.
 * - Email and browser push: only to players who don't have the game open right now.
 */
export function createNotifier(opts: NotifierOptions): Notifier {
  const log = opts.log ?? ((m: string) => console.log(`[notify] ${m}`));

  async function attempt(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      log(`sent ${what}`);
    } catch (err) {
      log(`failed ${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function sendPrivate(player: Player, contact: PlayerContact | null, subject: string, body: string, url: string) {
    if (!contact) return;
    const jobs: Promise<void>[] = [];
    const gone: string[] = [];
    if (opts.email && contact.email) {
      const to = contact.email;
      jobs.push(attempt(`email to ${player.name}`, () => opts.email!.send(to, subject, `${body}\n\n${url}`)));
    }
    if (opts.push) {
      for (const sub of contact.push) {
        jobs.push(
          attempt(`push to ${player.name}`, async () => {
            if ((await opts.push!.send(sub, { title: subject, body, url })) === 'gone') gone.push(sub.endpoint);
          }),
        );
      }
    }
    await Promise.all(jobs);
    if (gone.length > 0) {
      await opts.store.saveContact({ ...contact, push: contact.push.filter((s) => !gone.includes(s.endpoint)) });
      log(`removed ${gone.length} expired push subscription(s) for ${player.name}`);
    }
  }

  return {
    async notify(event) {
      try {
        const game = event.game;
        const url = `${opts.publicUrl}/?game=${game.id}`;
        const settings = await opts.store.getGameSettings(game.id);
        const webhook = opts.discord && settings?.discordWebhookUrl;

        if (event.kind === 'turn') {
          const player = game.players.find((p) => p.id === event.playerId);
          if (!player) return;
          const contact = await opts.store.getContact(player.id);
          const mention = contact?.discordUserId ? `<@${contact.discordUserId}>` : `**${plain(player.name)}**`;
          const jobs: Promise<void>[] = [];
          if (webhook) {
            jobs.push(
              attempt(`Discord turn post for ${player.name}`, () =>
                opts.discord!.post(
                  webhook,
                  `${mention}, ${player.passed ? 'you may react (Upgrade, Build or Move once) or skip' : "it's your turn"} (round ${game.round} of 8).\n${url}`,
                  contact?.discordUserId ? [contact.discordUserId] : [],
                ),
              ),
            );
          }
          if (!event.online.has(player.id)) {
            const body = player.passed
              ? `You may react in round ${game.round} of 8: Upgrade, Build or Move once, or skip.`
              : `It's your turn in round ${game.round} of 8.`;
            jobs.push(sendPrivate(player, contact, 'Your turn in Eclipsed', body, url));
          }
          await Promise.all(jobs);
          return;
        }

        if (event.kind === 'diplomacy') {
          const from = game.players.find((p) => p.id === event.from);
          const to = game.players.find((p) => p.id === event.to);
          if (!from || !to) return;
          const contact = await opts.store.getContact(to.id);
          const mention = contact?.discordUserId ? `<@${contact.discordUserId}>` : `**${plain(to.name)}**`;
          const jobs: Promise<void>[] = [];
          if (webhook) {
            jobs.push(
              attempt('Discord diplomacy post', () =>
                opts.discord!.post(webhook, `${mention}, ${plain(from.name)} offers diplomatic relations. Accept or decline any time.\n${url}`, contact?.discordUserId ? [contact.discordUserId] : []),
              ),
            );
          }
          if (!event.online.has(to.id)) {
            jobs.push(sendPrivate(to, contact, 'Eclipsed: an offer of diplomatic relations', `${from.name} offers to exchange ambassadors. Accept or decline any time.`, url));
          }
          await Promise.all(jobs);
          return;
        }

        if (event.kind === 'upkeep' || event.kind === 'battle') {
          const words =
            event.kind === 'upkeep'
              ? {
                  title: 'Eclipsed: upkeep is waiting for you',
                  body: `You can't pay upkeep for round ${game.round}. Trade resources or give up sectors to continue.`,
                  post: `you can't pay upkeep for round ${game.round}. The next round starts once you trade or give up sectors.`,
                }
              : {
                  title: 'Eclipsed: your battle is waiting for you',
                  body: `The battles of round ${game.round} need your decision. Fight them yourself, or let your orders finish them.`,
                  post: `the battles of round ${game.round} need your decision.`,
                };
          const jobs: Promise<void>[] = [];
          const mentions: string[] = [];
          const labels: string[] = [];
          for (const id of event.playerIds) {
            const player = game.players.find((p) => p.id === id);
            if (!player) continue;
            // A battle asks for many small decisions: don't ping someone who is there making them.
            if (event.kind === 'battle' && event.online.has(id)) continue;
            const contact = await opts.store.getContact(id);
            if (contact?.discordUserId) mentions.push(contact.discordUserId);
            labels.push(contact?.discordUserId ? `<@${contact.discordUserId}>` : `**${plain(player.name)}**`);
            if (!event.online.has(id)) {
              jobs.push(
                sendPrivate(player, contact, words.title, words.body, url),
              );
            }
          }
          if (webhook && labels.length > 0) {
            jobs.push(
              attempt(`Discord ${event.kind} post`, () =>
                opts.discord!.post(webhook, `${labels.join(' and ')}: ${words.post}\n${url}`, mentions),
              ),
            );
          }
          await Promise.all(jobs);
          return;
        }

        const sc = scores(game);
        const winners = game.players.filter((p) => game.winnerIds.includes(p.id));
        const best = winners[0] ? (sc[winners[0].id] ?? 0) : 0;
        const summary = `Game over. Winner: ${winners.map((w) => w.name).join(' and ')} with ${best} VP.`;
        const jobs: Promise<void>[] = [];
        if (webhook) jobs.push(attempt('Discord game-over post', () => opts.discord!.post(webhook, `${plain(summary)}\n${url}`, [])));
        for (const p of game.players) {
          if (event.online.has(p.id)) continue;
          jobs.push(opts.store.getContact(p.id).then((c) => sendPrivate(p, c, 'Eclipsed: game over', summary, url)));
        }
        await Promise.all(jobs);
      } catch (err) {
        log(`error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };
}

/** Keep player names from adding Discord formatting. */
function plain(text: string): string {
  return text.replace(/[*_`~|>\\]/g, '');
}
