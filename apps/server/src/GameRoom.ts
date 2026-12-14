import { Room, type Client } from '@colyseus/core';
import { activePlayer, applyMove, viewFor, type GameState, type Move } from '@eclipsed/rules';
import { isValidToken, publicIdFromToken } from './identity.js';
import { services } from './services.js';

export interface JoinOptions {
  gameId: string;
  /** Secret the browser keeps in localStorage. Only its hash is ever shown to others. */
  token: string;
  name?: string;
}

interface UserData {
  playerId: string;
}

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

  messages = {
    move: (client: Client, payload: unknown) => {
      const move = parseMove(payload);
      if (!move || move.type === 'join') {
        client.send('error', { message: 'Invalid move.' });
        return;
      }
      this.enqueue(client, move);
    },
  };

  async onCreate(options: JoinOptions) {
    const state = await services.store.load(String(options.gameId ?? ''));
    if (!state) throw new Error('Game not found.');
    this.game = state;
    console.log(`[room] opened game ${state.id} (v${state.version}, ${state.status})`);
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
    console.log(`[room] closed game ${this.game?.id}`);
  }

  private enqueue(client: Client, move: Move) {
    this.queue = this.queue.then(() => this.apply(client, move)).catch((err) => {
      console.error(`[room] game ${this.game.id}:`, err);
      client.send('error', { message: 'The server could not save that move. Try again.' });
    });
  }

  private async apply(client: Client, move: Move) {
    const playerId = playerOf(client);
    const result = applyMove(this.game, playerId, move);
    if (!result.ok) {
      client.send('error', { message: result.error });
      this.sendView(client);
      return;
    }
    const before = activePlayer(this.game)?.id;
    // Save first: a move only happens once it is safely stored.
    await services.store.save(result.state, this.game.version);
    this.game = result.state;
    this.broadcastViews();

    // Notifications never hold up the game: they run in the background.
    const online = new Set(this.clients.map(playerOf));
    const after = activePlayer(this.game)?.id;
    if (after && after !== before) {
      void services.notifier.notify({ kind: 'turn', game: this.game, playerId: after, online });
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
    client.send('view', viewFor(this.game, seated ? playerId : null));
  }
}

function playerOf(client: Client): string {
  return (client.userData as UserData | undefined)?.playerId ?? '';
}

/** Never trust the shape of what a client sends. */
export function parseMove(payload: unknown): Move | null {
  if (!payload || typeof payload !== 'object') return null;
  const m = payload as Record<string, unknown>;
  switch (m.type) {
    case 'start':
      return { type: 'start' };
    case 'pass':
      return { type: 'pass' };
    case 'join':
      return { type: 'join', name: String(m.name ?? '') };
    case 'explore': {
      const q = Number(m.q);
      const r = Number(m.r);
      return Number.isInteger(q) && Number.isInteger(r) ? { type: 'explore', q, r } : null;
    }
    default:
      return null;
  }
}
