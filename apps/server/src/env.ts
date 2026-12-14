import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Loads `.env` from the repo root, then `apps/server/.env`, if they exist.
 * Variables already set in the shell (or as Fly secrets) always win.
 * Skipped when ECLIPSED_SKIP_ENV_FILE=1 (the tests use it so your .env can't leak in).
 * Must be the first import in index.ts, before anything reads process.env.
 */
const here = dirname(fileURLToPath(import.meta.url));
const files = process.env.ECLIPSED_SKIP_ENV_FILE === '1' ? [] : [resolve(here, '../../../.env'), resolve(here, '../.env')];
for (const file of files) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
    console.log(`[env] loaded ${file}`);
  }
}
