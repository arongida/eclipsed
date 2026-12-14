import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import type { GameState } from '@eclipsed/rules';

/**
 * Where games live between moves. The server saves after every move, so a game
 * survives restarts and an empty room can be thrown away and rebuilt later.
 */
export interface GameStore {
  readonly kind: string;
  init(): Promise<void>;
  create(state: GameState): Promise<void>;
  load(id: string): Promise<GameState | null>;
  /** Save, but only if the stored copy is still at `expectedVersion`. */
  save(state: GameState, expectedVersion: number): Promise<void>;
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
      )`);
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
    const res = await this.pool.query<{ state: GameState }>('SELECT state FROM games WHERE id = $1', [id]);
    return res.rows[0]?.state ?? null;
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
  }

  private path(id: string): string {
    if (!/^[a-z0-9]+$/.test(id)) throw new Error('Bad game id.');
    return join(this.dir, `${id}.json`);
  }

  async create(state: GameState): Promise<void> {
    await this.write(state);
  }

  async load(id: string): Promise<GameState | null> {
    try {
      return JSON.parse(await readFile(this.path(id), 'utf8')) as GameState;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async save(state: GameState, expectedVersion: number): Promise<void> {
    const current = await this.load(state.id);
    if (!current || current.version !== expectedVersion) throw new VersionConflictError(state.id);
    await this.write(state);
  }

  private async write(state: GameState): Promise<void> {
    const file = this.path(state.id);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2));
    await rename(tmp, file);
  }

  async close(): Promise<void> {}
}

export function storeFromEnv(env = process.env): GameStore {
  if (env.DATABASE_URL) return new PostgresStore(env.DATABASE_URL);
  return new FileStore(env.DATA_DIR ?? '.data/games');
}
