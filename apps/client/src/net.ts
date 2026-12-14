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

/** The connection to one game, as seen by the scene. */
export class GameConnection {
  view: PlayerView | null = null;
  private viewListeners = new Set<Listener<PlayerView>>();
  private errorListeners = new Set<Listener<string>>();

  private constructor(private room: Room) {
    room.onMessage('view', (v: PlayerView) => {
      this.view = v;
      for (const l of this.viewListeners) l(v);
    });
    room.onMessage('error', (e: { message: string }) => {
      for (const l of this.errorListeners) l(e.message);
    });
  }

  static async join(gameId: string, name: string): Promise<GameConnection> {
    const room = await client.joinOrCreate('game', { gameId, token: playerToken(), name });
    return new GameConnection(room);
  }

  send(move: Move): void {
    this.room.send('move', move);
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
