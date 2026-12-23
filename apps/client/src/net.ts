import { Client, type Room } from '@colyseus/sdk';
import type { Move, PlayerView } from '@eclipsed/rules';

/** In dev the server runs on its own port; in production it serves this page. */
export const serverUrl: string =
  import.meta.env.VITE_SERVER_URL ?? (import.meta.env.DEV ? `http://${location.hostname}:2567` : location.origin);

const client = new Client(serverUrl);

/**
 * Tabs in one browser share storage, so add `&as=<anything>` to the URL to play
 * a second player from another tab while testing (e.g. `?game=abc&as=b`).
 */
const profile = new URLSearchParams(location.search).get('as')?.replace(/[^a-z0-9]/gi, '') || 'default';
const key = (name: string) => (profile === 'default' ? `eclipsed.${name}` : `eclipsed.${profile}.${name}`);

/**
 * A random secret this browser keeps, so you get your seat back when you return.
 * The server only ever shows others a hash of it.
 */
export function playerToken(): string {
  let id = localStorage.getItem(key('playerId'));
  if (!id) {
    id = crypto.randomUUID().replace(/-/g, '');
    localStorage.setItem(key('playerId'), id);
  }
  return id;
}

export function savedName(): string {
  return localStorage.getItem(key('name')) ?? '';
}

export function saveName(name: string): void {
  localStorage.setItem(key('name'), name);
}

/** Calls the server's JSON API as this browser's player. */
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${serverUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${playerToken()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}.`);
  return data;
}

export async function createGame(): Promise<string> {
  const res = await fetch(`${serverUrl}/api/games`, { method: 'POST' });
  if (!res.ok) throw new Error('Could not create a game.');
  return ((await res.json()) as { id: string }).id;
}

export interface GameSummary {
  id: string;
  status: 'lobby' | 'playing' | 'finished';
  round: number;
  players: { name: string; color: string }[];
}

export async function fetchGame(id: string): Promise<GameSummary | null> {
  const res = await fetch(`${serverUrl}/api/games/${encodeURIComponent(id)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Could not load the game.');
  return (await res.json()) as GameSummary;
}

type Listener<T> = (value: T) => void;

function joinRoom(gameId: string, name: string): Promise<Room> {
  return client.joinOrCreate('game', { gameId, token: playerToken(), name });
}

/** Wait, but stop early when the network returns or the tab is looked at again. */
function pauseOrWake(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      document.removeEventListener('visibilitychange', seen);
      resolve();
    };
    const seen = () => {
      if (document.visibilityState === 'visible') done();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
    document.addEventListener('visibilitychange', seen);
  });
}

/** The connection to one game, as seen by the scene. */
export class GameConnection {
  view: PlayerView | null = null;
  private viewListeners = new Set<Listener<PlayerView>>();
  private errorListeners = new Set<Listener<string>>();

  private onlineListeners = new Set<Listener<boolean>>();
  private room!: Room;
  private online = false;

  private constructor(
    private gameId: string,
    private name: string,
    room: Room,
  ) {
    this.attach(room);
  }

  static async join(gameId: string, name: string): Promise<GameConnection> {
    return new GameConnection(gameId, name, await joinRoom(gameId, name));
  }

  private attach(room: Room) {
    this.room = room;
    // We rejoin ourselves: a seat belongs to the player's token, not to one connection,
    // so joining again works even after the server restarted, which the SDK's own
    // reconnection can't survive.
    room.reconnection.enabled = false;
    room.onMessage('view', (v: PlayerView) => {
      this.view = v;
      for (const l of this.viewListeners) l(v);
    });
    room.onMessage('error', (e: { message: string }) => this.fail(e.message));
    room.onLeave(() => void this.rejoin());
    this.setOnline(true);
  }

  /** The connection dropped (sleep, network change, new deploy): keep trying until it's back. */
  private async rejoin() {
    this.setOnline(false);
    for (let wait = 500; ; wait = Math.min(wait * 2, 10_000)) {
      await pauseOrWake(wait);
      try {
        // Without a name the server only lets us watch: whoever left the lobby shouldn't
        // be put back in because a connection dropped.
        this.attach(await joinRoom(this.gameId, this.view && !this.view.you ? '' : this.name));
        return;
      } catch {
        // Still unreachable; wait longer and try again.
      }
    }
  }

  private setOnline(online: boolean) {
    this.online = online;
    for (const l of this.onlineListeners) l(online);
  }

  private fail(message: string) {
    for (const l of this.errorListeners) l(message);
  }

  send(move: Move): void {
    if (!this.online) {
      this.fail('Not connected right now. Reconnecting…');
      return;
    }
    this.room.send('move', move);
  }

  /** Take a seat in the lobby after watching it. */
  takeSeat(): void {
    this.send({ type: 'join', name: this.name });
  }

  /** Told `false` when the connection drops and `true` when it's back. */
  onOnline(l: Listener<boolean>): () => void {
    this.onlineListeners.add(l);
    return () => this.onlineListeners.delete(l);
  }

  onView(l: Listener<PlayerView>): () => void {
    this.viewListeners.add(l);
    if (this.view) l(this.view);
    return () => this.viewListeners.delete(l);
  }

  onError(l: Listener<string>): () => void {
    this.errorListeners.add(l);
    return () => this.errorListeners.delete(l);
  }
}
