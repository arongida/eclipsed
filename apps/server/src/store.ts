import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { upgradeState, type GameState } from '@eclipsed/rules';

/** How to reach one player. Private: never part of a game view. */
export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PlayerContact {
  playerId: string;
  email: string | null;
  /** Numeric Discord user id, used to @mention the player in the game's channel. */
  discordUserId: string | null;
  push: PushSubscriptionData[];
}

/** Per-game settings only the host can change. Private: the webhook URL lets anyone post. */
export interface GameSettings {
  gameId: string;
  discordWebhookUrl: string | null;
}

export function emptyContact(playerId: string): PlayerContact {
  return { playerId, email: null, discordUserId: null, push: [] };
}

/**
 * Where games live between moves. The server saves after every move, so a game
 * survives restarts and an empty room can be thrown away and rebuilt later.
 */
export interface GameStore {
  readonly kind: string;
  init(): Promise<void>;
  create(state: GameState): Promise<void>;
  load(id: string): Promise<GameState | null>;
  /** Returns null if the game doesn't exist or was saved by a version that can't be upgraded. */
  /** Save, but only if the stored copy is still at `expectedVersion`. */
  save(state: GameState, expectedVersion: number): Promise<void>;
  getContact(playerId: string): Promise<PlayerContact | null>;
  saveContact(contact: PlayerContact): Promise<void>;
  getGameSettings(gameId: string): Promise<GameSettings | null>;
  saveGameSettings(settings: GameSettings): Promise<void>;
  close(): Promise<void>;
}

export class VersionConflictError extends Error {
  constructor(id: string) {
    super(`Game ${id} was changed by someone else; reload it.`);
  }
}

/** Postgres store. Used whenever DATABASE_URL is set (Fly Managed Postgres in production). */
export class PostgresStore implements GameStore {
  readonly kind = 'postgres';
  private pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 5 });
    // The database may drop idle connections (failover, maintenance). Without a listener
    // that would crash the process; the pool opens a new connection on the next query.
    this.pool.on('error', (err) => console.warn('[store] lost an idle database connection:', err.message));
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS games (
        id          TEXT PRIMARY KEY,
        version     INTEGER NOT NULL,
        status      TEXT NOT NULL,
        state       JSONB NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS player_contacts (
        player_id   TEXT PRIMARY KEY,
        contact     JSONB NOT NULL,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS game_settings (
        game_id     TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
        settings    JSONB NOT NULL,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
  }

  async getContact(playerId: string): Promise<PlayerContact | null> {
    const res = await this.pool.query<{ contact: PlayerContact }>(
      'SELECT contact FROM player_contacts WHERE player_id = $1',
      [playerId],
    );
    return res.rows[0]?.contact ?? null;
  }

  async saveContact(contact: PlayerContact): Promise<void> {
    await this.pool.query(
      `INSERT INTO player_contacts (player_id, contact) VALUES ($1, $2)
       ON CONFLICT (player_id) DO UPDATE SET contact = EXCLUDED.contact, updated_at = now()`,
      [contact.playerId, contact],
    );
  }

  async getGameSettings(gameId: string): Promise<GameSettings | null> {
    const res = await this.pool.query<{ settings: GameSettings }>(
      'SELECT settings FROM game_settings WHERE game_id = $1',
      [gameId],
    );
    return res.rows[0]?.settings ?? null;
  }

  async saveGameSettings(settings: GameSettings): Promise<void> {
    await this.pool.query(
      `INSERT INTO game_settings (game_id, settings) VALUES ($1, $2)
       ON CONFLICT (game_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()`,
      [settings.gameId, settings],
    );
  }

  async create(state: GameState): Promise<void> {
    await this.pool.query('INSERT INTO games (id, version, status, state) VALUES ($1, $2, $3, $4)', [
      state.id,
      state.version,
      state.status,
      state,
    ]);
  }

  async load(id: string): Promise<GameState | null> {
    const res = await this.pool.query<{ state: unknown }>('SELECT state FROM games WHERE id = $1', [id]);
    return res.rows[0] ? upgradeState(res.rows[0].state) : null;
  }

  async save(state: GameState, expectedVersion: number): Promise<void> {
    const res = await this.pool.query(
      'UPDATE games SET state = $1, version = $2, status = $3, updated_at = now() WHERE id = $4 AND version = $5',
      [state, state.version, state.status, state.id, expectedVersion],
    );
    if (res.rowCount !== 1) throw new VersionConflictError(state.id);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** JSON files on disk. For local development without a database. */
export class FileStore implements GameStore {
  readonly kind = 'file';

  constructor(private dir: string) {}

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await mkdir(join(this.dir, 'players'), { recursive: true });
    await mkdir(join(this.dir, 'settings'), { recursive: true });
  }

  private path(id: string): string {
    if (!/^[a-z0-9]+$/.test(id)) throw new Error('Bad game id.');
    return join(this.dir, `${id}.json`);
  }

  async getContact(playerId: string): Promise<PlayerContact | null> {
    return readJson<PlayerContact>(join(this.dir, 'players', `${safeName(playerId)}.json`));
  }

  async saveContact(contact: PlayerContact): Promise<void> {
    await writeJson(join(this.dir, 'players', `${safeName(contact.playerId)}.json`), contact);
  }

  async getGameSettings(gameId: string): Promise<GameSettings | null> {
    return readJson<GameSettings>(join(this.dir, 'settings', `${safeName(gameId)}.json`));
  }

  async saveGameSettings(settings: GameSettings): Promise<void> {
    await writeJson(join(this.dir, 'settings', `${safeName(settings.gameId)}.json`), settings);
  }

  async create(state: GameState): Promise<void> {
    await this.write(state);
  }

  async load(id: string): Promise<GameState | null> {
    const raw = await readJson<unknown>(this.path(id));
    return raw ? upgradeState(raw) : null;
  }

  async save(state: GameState, expectedVersion: number): Promise<void> {
    const current = await this.load(state.id);
    if (!current || current.version !== expectedVersion) throw new VersionConflictError(state.id);
    await this.write(state);
  }

  private async write(state: GameState): Promise<void> {
    await writeJson(this.path(state.id), state);
  }

  async close(): Promise<void> {}
}

function safeName(id: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('Bad id.');
  return id;
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

export function storeFromEnv(env = process.env): GameStore {
  if (env.DATABASE_URL) return new PostgresStore(env.DATABASE_URL);
  return new FileStore(env.DATA_DIR ?? '.data/games');
}
