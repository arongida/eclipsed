import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyMove, createGame, type GameState } from '@eclipsed/rules';
import { discordWebhook, type DiscordChannel, type EmailChannel, type PushChannel } from '../src/notify/channels.js';
import { createNotifier } from '../src/notify/notifier.js';
import { FileStore } from '../src/store.js';

const WEBHOOK = 'https://discord.com/api/webhooks/123456789/abc_DEF-123';

function startedGame(): GameState {
  let s = createGame('game1', 7);
  for (const [id, name] of [['alice', 'Alice'], ['bob', 'Bob*']] as const) {
    const r = applyMove(s, id, { type: 'join', name });
    assert.ok(r.ok);
    s = r.state;
  }
  const r = applyMove(s, 'alice', { type: 'start' });
  assert.ok(r.ok);
  return r.state;
}

async function setup() {
  const store = new FileStore(await mkdtemp(join(tmpdir(), 'eclipsed-notify-')));
  await store.init();
  const sent = { discord: [] as { content: string; mentions: string[] }[], email: [] as string[], push: [] as string[] };
  const discord: DiscordChannel = {
    async post(_url, content, mentions) {
      sent.discord.push({ content, mentions });
    },
  };
  const email: EmailChannel = {
    async send(to, subject) {
      sent.email.push(`${to}: ${subject}`);
    },
  };
  const goneEndpoints = new Set<string>();
  const push: PushChannel = {
    publicKey: 'test',
    async send(sub) {
      if (goneEndpoints.has(sub.endpoint)) return 'gone';
      sent.push.push(sub.endpoint);
      return 'sent';
    },
  };
  const logs: string[] = [];
  const notifier = createNotifier({ store, publicUrl: 'https://eclipsed.example', discord, email, push, log: (m) => logs.push(m) });
  return { store, notifier, sent, goneEndpoints, logs };
}

const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: 'k', auth: 'a' } });

test('your turn: Discord mention, plus email and push while you are away', async () => {
  const { store, notifier, sent } = await setup();
  const game = startedGame();
  await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: WEBHOOK });
  await store.saveContact({ playerId: 'bob', email: 'bob@example.com', discordUserId: '123456789012345678', push: [sub(1)] });

  await notifier.notify({ kind: 'turn', game, playerId: 'bob', online: new Set(['alice']) });

  assert.equal(sent.discord.length, 1);
  assert.match(sent.discord[0]!.content, /^<@123456789012345678>, it's your turn \(round 1 of 8\)/);
  assert.match(sent.discord[0]!.content, /https:\/\/eclipsed\.example\/\?game=game1/);
  assert.deepEqual(sent.discord[0]!.mentions, ['123456789012345678']);
  assert.deepEqual(sent.email, ['bob@example.com: Your turn in Eclipsed']);
  assert.deepEqual(sent.push, ['https://push.example/1']);
});

test('no email or push while you have the game open', async () => {
  const { store, notifier, sent } = await setup();
  const game = startedGame();
  await store.saveContact({ playerId: 'bob', email: 'bob@example.com', discordUserId: null, push: [sub(1)] });
  await notifier.notify({ kind: 'turn', game, playerId: 'bob', online: new Set(['bob']) });
  assert.deepEqual(sent, { discord: [], email: [], push: [] });
});

test('a name without a Discord id is shown in bold, without its own formatting', async () => {
  const { store, notifier, sent } = await setup();
  const game = startedGame();
  await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: WEBHOOK });
  await notifier.notify({ kind: 'turn', game, playerId: 'bob', online: new Set() });
  assert.match(sent.discord[0]!.content, /^\*\*Bob\*\*, it's your turn/);
  assert.deepEqual(sent.discord[0]!.mentions, []);
});

test('expired push subscriptions are removed', async () => {
  const { store, notifier, goneEndpoints } = await setup();
  const game = startedGame();
  await store.saveContact({ playerId: 'bob', email: null, discordUserId: null, push: [sub(1), sub(2)] });
  goneEndpoints.add('https://push.example/1');
  await notifier.notify({ kind: 'turn', game, playerId: 'bob', online: new Set() });
  assert.deepEqual((await store.getContact('bob'))?.push.map((s) => s.endpoint), ['https://push.example/2']);
});

test('a failing channel never throws into the game', async () => {
  const store = new FileStore(await mkdtemp(join(tmpdir(), 'eclipsed-notify-')));
  await store.init();
  const game = startedGame();
  await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: WEBHOOK });
  await store.saveContact({ playerId: 'bob', email: 'bob@example.com', discordUserId: null, push: [] });
  const logs: string[] = [];
  const boom = async () => {
    throw new Error('down');
  };
  const notifier = createNotifier({
    store,
    publicUrl: 'https://x',
    discord: { post: boom },
    email: { send: boom },
    log: (m) => logs.push(m),
  });
  await notifier.notify({ kind: 'turn', game, playerId: 'bob', online: new Set() });
  assert.equal(logs.filter((l) => l.startsWith('failed')).length, 2);
});

test('the Discord webhook payload never allows @everyone', async () => {
  let body: Record<string, unknown> = {};
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await discordWebhook(fakeFetch).post(WEBHOOK, '@everyone hi', []);
  assert.deepEqual(body.allowed_mentions, { parse: [], users: [] });
  await assert.rejects(discordWebhook(fakeFetch).post('https://evil.example/api/webhooks/1/x', 'hi', []));
});

test('upkeep: everyone who is short gets pinged, privately only while away', async () => {
  const { store, notifier, sent } = await setup();
  const game = startedGame();
  await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: WEBHOOK });
  await store.saveContact({ playerId: 'alice', email: 'alice@example.com', discordUserId: '111111111111111111', push: [] });
  await store.saveContact({ playerId: 'bob', email: 'bob@example.com', discordUserId: null, push: [] });

  await notifier.notify({ kind: 'upkeep', game, playerIds: ['alice', 'bob'], online: new Set(['alice']) });

  assert.equal(sent.discord.length, 1);
  assert.match(sent.discord[0]!.content, /^<@111111111111111111> and \*\*Bob\*\*: you can't pay upkeep/);
  assert.deepEqual(sent.discord[0]!.mentions, ['111111111111111111']);
  assert.deepEqual(sent.email, ['bob@example.com: Eclipsed: upkeep is waiting for you']);
});

test('diplomacy: the player offered relations is pinged, privately only while away', async () => {
  const { store, notifier, sent } = await setup();
  const game = startedGame();
  await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: WEBHOOK });
  await store.saveContact({ playerId: 'bob', email: 'bob@example.com', discordUserId: '222222222222222222', push: [] });

  await notifier.notify({ kind: 'diplomacy', game, from: 'alice', to: 'bob', online: new Set(['alice']) });
  assert.equal(sent.discord.length, 1);
  assert.match(sent.discord[0]!.content, /^<@222222222222222222>, Alice offers diplomatic relations/);
  assert.deepEqual(sent.email, ['bob@example.com: Eclipsed: an offer of diplomatic relations']);

  await notifier.notify({ kind: 'diplomacy', game, from: 'alice', to: 'bob', online: new Set(['bob']) });
  assert.equal(sent.email.length, 1, 'no email while Bob is online');
});

test('battle: players who must decide are pinged, privately only while away', async () => {
  const { store, notifier, sent } = await setup();
  const game = startedGame();
  await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: WEBHOOK });
  await store.saveContact({ playerId: 'bob', email: 'bob@example.com', discordUserId: '222222222222222222', push: [] });

  await notifier.notify({ kind: 'battle', game, playerIds: ['bob'], online: new Set() });
  assert.match(sent.discord[0]!.content, /^<@222222222222222222>: the battles of round 1 need your decision/);
  assert.deepEqual(sent.email, ['bob@example.com: Eclipsed: your battle is waiting for you']);

  await notifier.notify({ kind: 'battle', game, playerIds: ['bob'], online: new Set(['bob']) });
  assert.equal(sent.discord.length, 1, 'no ping for every decision while Bob is playing');
  assert.equal(sent.email.length, 1, 'no email while Bob is online');
});
