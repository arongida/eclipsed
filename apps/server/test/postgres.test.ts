/** The Postgres store against a real database. Runs only with TEST_DATABASE_URL set. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { applyMove, createGame } from '@eclipsed/rules';
import { PostgresStore, VersionConflictError } from '../src/store.js';

const url = process.env.TEST_DATABASE_URL;
const id = () => `t${Math.random().toString(36).slice(2, 10)}`;

test('games, versions, contacts and settings survive a round trip', { skip: !url }, async () => {
  const store = new PostgresStore(url!);
  try {
    await store.init();
    await store.init(); // safe to run on every start
    const game = createGame(id(), 1);
    await store.create(game);
    const joined = applyMove(game, 'a', { type: 'join', name: 'Áron' });
    assert.ok(joined.ok);
    await store.save(joined.state, game.version);
    assert.deepEqual(await store.load(game.id), joined.state);
    await assert.rejects(store.save(joined.state, game.version), VersionConflictError);
    assert.equal(await store.load('nope'), null);

    const contact = { playerId: id(), email: 'a@example.com', push: [] };
    await store.saveContact(contact);
    await store.saveContact({ ...contact, email: 'b@example.com' });
    assert.equal((await store.getContact(contact.playerId))?.email, 'b@example.com');
    await store.saveGameSettings({ gameId: game.id, discordWebhookUrl: 'https://discord.com/api/webhooks/1/x' });
    assert.equal((await store.getGameSettings(game.id))?.gameId, game.id);
  } finally {
    await store.close();
  }
});

test('a dropped database connection does not take the server down', { skip: !url }, async () => {
  const named = new URL(url!);
  const app = id();
  named.searchParams.set('application_name', app);
  const store = new PostgresStore(named.toString());
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  try {
    await store.init();
    const res = await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1', [app]);
    assert.ok(res.rowCount! > 0);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await store.load('nope'), null, 'the next query opens a new connection');
  } finally {
    await admin.end();
    await store.close();
  }
});
