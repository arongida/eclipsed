import { Room, type Client } from '@colyseus/core';
import { SHIP_TYPES, TECH_CATEGORIES, activePlayer, applyMove, combatWaiting, isComputer, isSpecies, nextComputerMove, viewFor, type ShipType, type GameState, type InfluenceStep, type Move } from '@eclipsed/rules';
import { isValidToken, publicIdFromToken } from './identity.js';
import { services } from './services.js';
import { VersionConflictError } from './store.js';

export interface JoinOptions {
  gameId: string;
  /** Secret the browser keeps in localStorage. Only its hash is ever shown to others. */
  token: string;
  name?: string;
}

interface UserData {
  playerId: string;
}

/** How long bots wait before trying again after a move couldn't be saved. */
const BOT_RETRY_MS = 5000;
/** Pause between computer moves so people can follow them (0 in tests). */
const BOT_DELAY_MS = Number(process.env.BOT_DELAY_MS ?? 700);

/**
 * One live room per game that someone currently has open. The room is only a
 * cache: the game itself lives in the store and is saved after every move, so
 * the room is disposed when the last player leaves and rebuilt on the next visit.
 */
export class GameRoom extends Room {
  maxClients = 16;
  autoDispose = true;

  private game!: GameState;
  /** Moves are applied one at a time, in arrival order. */
  private queue: Promise<void> = Promise.resolve();
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set once the room is gone: a move still being saved then must not wake the bots. */
  private closed = false;

  messages = {
    move: (client: Client, payload: unknown) => {
      const move = parseMove(payload);
      if (!move) {
        client.send('error', { message: 'Invalid move.' });
        return;
      }
      this.enqueue(client, move);
    },
  };

  async onCreate(options: JoinOptions) {
    const state = await services.store.load(String(options.gameId ?? ''));
    if (!state) throw new Error('Game not found, or made with a version of Eclipsed that can no longer open it.');
    this.game = state;
    console.log(`[room] opened game ${state.id} (v${state.version}, ${state.status})`);
    // Bots pick up where they left off when someone opens the game again.
    this.scheduleBots();
  }

  onJoin(client: Client, options: JoinOptions) {
    if (!isValidToken(options.token)) throw new Error('Missing or invalid player token.');
    const playerId = publicIdFromToken(options.token);
    (client as Client & { userData: UserData }).userData = { playerId };

    const seated = this.game.players.some((p) => p.id === playerId);
    if (!seated && this.game.status === 'lobby' && options.name) {
      this.enqueue(client, { type: 'join', name: options.name });
    } else {
      this.sendView(client);
    }
  }

  onDispose() {
    this.closed = true;
    if (this.botTimer) clearTimeout(this.botTimer);
    console.log(`[room] closed game ${this.game?.id}`);
  }

  private enqueue(client: Client, move: Move) {
    this.queue = this.queue.then(() => this.apply(playerOf(client), move, client)).catch(async (err) => {
      console.error(`[room] game ${this.game.id}:`, err);
      await this.reloadAfter(err);
      client.send('error', { message: 'The server could not save that move. Try again.' });
    });
  }

  /**
   * Bots and players on autopilot move one at a time after a short pause, through the
   * same queue as everyone else. Runs while the room is open, which it is while anyone
   * has the game up; otherwise they carry on when someone next opens it.
   */
  private scheduleBots(delay = BOT_DELAY_MS) {
    if (this.closed || this.botTimer || !nextComputerMove(this.game)) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      this.queue = this.queue
        .then(async () => {
          const next = nextComputerMove(this.game);
          if (next) await this.apply(next.playerId, next.move, null);
        })
        .catch(async (err) => {
          console.error(`[room] game ${this.game.id} bot:`, err);
          await this.reloadAfter(err);
          // Try again in a while, or the game would stand still on a bot's turn.
          this.scheduleBots(BOT_RETRY_MS);
        });
    }, delay);
  }

  /**
   * The stored game is newer than ours (say, a save went through but its reply got lost).
   * Take the stored one, or every later move would be refused too.
   */
  private async reloadAfter(err: unknown) {
    if (!(err instanceof VersionConflictError)) return;
    try {
      const stored = await services.store.load(this.game.id);
      if (!stored) return;
      this.game = stored;
      this.broadcastViews();
      this.scheduleBots();
    } catch (e) {
      console.error(`[room] game ${this.game.id} reload:`, e);
    }
  }

  private async apply(playerId: string, move: Move, client: Client | null) {
    const result = applyMove(this.game, playerId, move);
    if (!result.ok) {
      if (client) {
        client.send('error', { message: result.error });
        this.sendView(client);
      }
      return;
    }
    const before = activePlayer(this.game)?.id;
    const shortBefore = new Set(this.game.phase === 'upkeep' ? this.game.upkeepPending : []);
    const fightingBefore = new Set(combatWaiting(this.game));
    // Save first: a move only happens once it is safely stored.
    await services.store.save(result.state, this.game.version);
    this.game = result.state;
    this.broadcastViews();
    this.scheduleBots();

    // Notifications never hold up the game: they run in the background.
    // Computer seats never need waking up.
    const online = new Set([...this.clients.map(playerOf), ...this.game.players.filter(isComputer).map((p) => p.id)]);
    const after = activePlayer(this.game)?.id;
    if (after && after !== before && !isComputer(this.game.players.find((p) => p.id === after)!)) {
      void services.notifier.notify({ kind: 'turn', game: this.game, playerId: after, online });
    }
    const human = (id: string) => !isComputer(this.game.players.find((p) => p.id === id) ?? {});
    const newlyShort = this.game.phase === 'upkeep' ? this.game.upkeepPending.filter((id) => !shortBefore.has(id) && human(id)) : [];
    if (newlyShort.length > 0) {
      void services.notifier.notify({ kind: 'upkeep', game: this.game, playerIds: newlyShort, online });
    }
    const called = combatWaiting(this.game).filter((id) => !fightingBefore.has(id) && human(id));
    if (called.length > 0) {
      void services.notifier.notify({ kind: 'battle', game: this.game, playerIds: called, online });
    }
    if (move.type === 'proposeDiplomacy' && human(move.to)) {
      void services.notifier.notify({ kind: 'diplomacy', game: this.game, from: playerId, to: move.to, online });
    }
    if (result.state.status === 'finished' && move.type !== 'join') {
      void services.notifier.notify({ kind: 'gameOver', game: this.game, online });
    }
  }

  private broadcastViews() {
    for (const client of this.clients) this.sendView(client);
  }

  /** Each client gets only what its player may see. */
  private sendView(client: Client) {
    const playerId = playerOf(client);
    const seated = this.game.players.some((p) => p.id === playerId);
    const view = viewFor(this.game, seated ? playerId : null);
    if (this.game.kicked?.some((k) => k.id === playerId)) view.removed = true;
    client.send('view', view);
  }
}

function playerOf(client: Client): string {
  return (client.userData as UserData | undefined)?.playerId ?? '';
}

const RESOURCE_NAMES = ['money', 'science', 'materials'] as const;

function int(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

function hexOf(v: unknown): { q: number; r: number } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const q = int(o.q);
  const r = int(o.r);
  return q === null || r === null ? null : { q, r };
}

function shipTypeOf(v: unknown): ShipType | null {
  return SHIP_TYPES.find((t) => t === v) ?? null;
}

function resourceOf(v: unknown): (typeof RESOURCE_NAMES)[number] | null {
  return RESOURCE_NAMES.find((r) => r === v) ?? null;
}

/** Never trust the shape of what a client sends. */
export function parseMove(payload: unknown): Move | null {
  if (!payload || typeof payload !== 'object') return null;
  const m = payload as Record<string, unknown>;
  switch (m.type) {
    case 'start':
    case 'discardSector':
    case 'swapSector':
    case 'endExplore':
      return { type: m.type };
    case 'pass':
      return { type: 'pass', reactions: m.reactions !== false };
    case 'skipReaction':
      return { type: 'skipReaction', rest: m.rest === true };
    case 'resolveDiscovery':
      return Number.isInteger(m.index) && (m.index as number) >= 0 && (m.index as number) < 64
        ? { type: 'resolveDiscovery', index: m.index as number, keep: m.keep === true }
        : null;
    case 'abandonSector': {
      const h = hexOf(m);
      return h ? { type: 'abandonSector', ...h } : null;
    }
    case 'join':
      return { type: 'join', name: String(m.name ?? '') };
    case 'explore': {
      const h = hexOf(m);
      return h ? { type: 'explore', ...h } : null;
    }
    case 'placeSector': {
      const rotation = int(m.rotation);
      return rotation === null ? null : { type: 'placeSector', rotation, takeControl: m.takeControl === true };
    }
    case 'influence': {
      if (!Array.isArray(m.steps) || m.steps.length > 4) return null;
      const steps: InfluenceStep[] = [];
      for (const raw of m.steps as unknown[]) {
        const st = (raw ?? {}) as Record<string, unknown>;
        const from = st.from === 'track' ? 'track' : hexOf(st.from);
        const to = st.to === 'track' ? 'track' : hexOf(st.to);
        if (!from || !to) return null;
        steps.push({ from, to });
      }
      return { type: 'influence', steps };
    }
    case 'research': {
      if (typeof m.tech !== 'string' || m.tech.length >= 40) return null;
      if (m.also !== undefined && (typeof m.also !== 'string' || m.also.length >= 40)) return null;
      const move: Move = m.also === undefined ? { type: 'research', tech: m.tech } : { type: 'research', tech: m.tech, also: m.also };
      if (m.tracks === undefined) return move;
      if (!m.tracks || typeof m.tracks !== 'object') return null;
      // Only the techs being bought can have a track.
      const tracks: Record<string, (typeof TECH_CATEGORIES)[number]> = {};
      for (const id of [m.tech, m.also as string | undefined]) {
        if (!id || !Object.hasOwn(m.tracks, id)) continue;
        const track = TECH_CATEGORIES.find((t) => t === (m.tracks as Record<string, unknown>)[id]);
        if (!track) return null;
        tracks[id] = track;
      }
      return { ...move, tracks };
    }
    case 'claimRelic': {
      const resource = resourceOf(m.resource);
      return resource ? { type: 'claimRelic', resource } : null;
    }
    case 'setDiplomacy':
      return typeof m.on === 'boolean' ? { type: 'setDiplomacy', on: m.on } : null;
    case 'proposeDiplomacy': {
      const cube = resourceOf(m.cube);
      return typeof m.to === 'string' && m.to.length < 64 && cube ? { type: 'proposeDiplomacy', to: m.to, cube } : null;
    }
    case 'answerDiplomacy': {
      if (typeof m.from !== 'string' || m.from.length >= 64 || typeof m.accept !== 'boolean') return null;
      if (!m.accept) return { type: 'answerDiplomacy', from: m.from, accept: false };
      const cube = resourceOf(m.cube);
      return cube ? { type: 'answerDiplomacy', from: m.from, accept: true, cube } : null;
    }
    case 'addBot':
      return { type: 'addBot' };
    case 'leave':
      return { type: 'leave' };
    case 'removeBot':
    case 'kick':
    case 'unkick':
      return typeof m.playerId === 'string' && m.playerId.length < 64 ? { type: m.type, playerId: m.playerId } : null;
    case 'setOrders': {
      const o = (m.orders ?? {}) as Record<string, unknown>;
      const target = ['smart', 'weakest', 'biggest'].find((x) => x === o.target) as 'smart' | 'weakest' | 'biggest' | undefined;
      const retreat = ['never', 'outgunned', 'firstLoss'].find((x) => x === o.retreat) as 'never' | 'outgunned' | 'firstLoss' | undefined;
      return target && retreat && typeof o.claim === 'boolean' && (o.fight === undefined || o.fight === 'manual' || o.fight === 'auto')
        ? { type: 'setOrders', orders: { target, retreat, claim: o.claim, ...(o.fight ? { fight: o.fight } : {}) } }
        : null;
    }
    case 'battleAttack':
    case 'battleAuto': {
      const h = hexOf(m);
      return h ? { type: m.type, ...h } : null;
    }
    case 'battleRetreat': {
      const h = hexOf(m);
      const to = hexOf(m.to);
      return h && to ? { type: 'battleRetreat', ...h, to } : null;
    }
    case 'battleAssign': {
      const h = hexOf(m);
      if (!h || !Array.isArray(m.targets) || m.targets.length > 200) return null;
      const targets = m.targets as unknown[];
      return targets.every((t): t is string | null => t === null || (typeof t === 'string' && t.length < 40)) ? { type: 'battleAssign', ...h, targets } : null;
    }
    case 'bombard': {
      const h = hexOf(m);
      if (!h || !Array.isArray(m.planets) || m.planets.length > 16) return null;
      const planets = (m.planets as unknown[]).map((x) => (Number.isInteger(x) ? (x as number) : null));
      return planets.every((x): x is number => x !== null) ? { type: 'bombard', ...h, planets } : null;
    }
    case 'claimSector': {
      const h = hexOf(m);
      return h && typeof m.take === 'boolean' ? { type: 'claimSector', ...h, take: m.take } : null;
    }
    case 'setAutopilot':
      return typeof m.on === 'boolean' ? { type: 'setAutopilot', on: m.on } : null;
    case 'chooseSpecies':
      return isSpecies(m.species) ? { type: 'chooseSpecies', species: m.species } : null;
    case 'upgrade': {
      if (!Array.isArray(m.changes) || m.changes.length > 16) return null;
      const changes: { ship: ShipType; slot: number; part: string | null }[] = [];
      for (const raw of m.changes as unknown[]) {
        const c = (raw ?? {}) as Record<string, unknown>;
        const ship = shipTypeOf(c.ship);
        const slot = int(c.slot);
        const part = c.part === null ? null : typeof c.part === 'string' && c.part.length < 40 ? c.part : undefined;
        if (!ship || slot === null || part === undefined) return null;
        changes.push({ ship, slot, part });
      }
      return { type: 'upgrade', changes };
    }
    case 'build': {
      if (!Array.isArray(m.builds) || m.builds.length > 4) return null;
      const builds: { ship: ShipType | 'orbital' | 'monolith'; q: number; r: number }[] = [];
      for (const raw of m.builds as unknown[]) {
        const b = (raw ?? {}) as Record<string, unknown>;
        const ship = b.ship === 'orbital' || b.ship === 'monolith' ? b.ship : shipTypeOf(b.ship);
        const h = hexOf(b);
        if (!ship || !h) return null;
        builds.push({ ship, ...h });
      }
      return { type: 'build', builds };
    }
    case 'move': {
      if (!Array.isArray(m.moves) || m.moves.length > 6) return null;
      const moves: { shipId: string; path: { q: number; r: number }[] }[] = [];
      for (const raw of m.moves as unknown[]) {
        const mv = (raw ?? {}) as Record<string, unknown>;
        if (typeof mv.shipId !== 'string' || !Array.isArray(mv.path) || mv.path.length > 6) return null;
        const path = (mv.path as unknown[]).map(hexOf);
        if (path.some((h) => !h)) return null;
        moves.push({ shipId: mv.shipId, path: path as { q: number; r: number }[] });
      }
      return { type: 'move', moves };
    }
    case 'colonize': {
      const h = hexOf(m);
      const planet = int(m.planet);
      const cube = resourceOf(m.cube);
      return h && planet !== null && cube ? { type: 'colonize', ...h, planet, cube } : null;
    }
    case 'trade': {
      const from = resourceOf(m.from);
      const to = resourceOf(m.to);
      const amount = int(m.amount);
      return from && to && amount !== null ? { type: 'trade', from, to, amount } : null;
    }
    default:
      return null;
  }
}
