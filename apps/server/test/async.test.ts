/**
 * End-to-end check of the async loop: two players join over WebSockets, take
 * turns, everyone leaves, the server restarts, and the game is still there.
 *
 * Uses a temp folder by default. Set TEST_DATABASE_URL to run it against Postgres.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, type Room } from '@colyseus/sdk';
import { explorableZones, tile, type PlayerView } from '@eclipsed/rules';

const port = 2600 + Math.floor(Math.random() * 300);
const url = `http://127.0.0.1:${port}`;

async function startServer(dataDir: string): Promise<ChildProcess> {
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir, ECLIPSED_SKIP_ENV_FILE: '1', BOT_DELAY_MS: '0' } as NodeJS.ProcessEnv;
  if (process.env.TEST_DATABASE_URL) env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  else delete env.DATABASE_URL;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stderr?.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${url}/health`)).ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error('Server did not start.');
}

async function stopServer(child: ChildProcess) {
  const exited = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  await exited;
}

/** Join and wait for the first view (or the next one that matches). */
async function joinGame(gameId: string, token: string, name: string) {
  const room = await new Client(url).joinOrCreate('game', { gameId, token, name });
  const views: PlayerView[] = [];
  const errors: string[] = [];
  room.onMessage('view', (v: PlayerView) => views.push(v));
  room.onMessage('error', (e: { message: string }) => errors.push(e.message));
  return { room, views, errors };
}

async function until<T>(get: () => T | undefined, what: string, tries = 100): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = get();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

const A = 'token-aaaaaaaaaaaaaaaa';
const B = 'token-bbbbbbbbbbbbbbbb';

const latest = (views: PlayerView[], pred: (v: PlayerView) => boolean = () => true) =>
  views.findLast((v) => pred(v));

test('a game survives everyone leaving and a server restart', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'eclipsed-'));
  let server = await startServer(dataDir);
  let rooms: Room[] = [];
  try {
    const { id } = (await (await fetch(`${url}/api/games`, { method: 'POST' })).json()) as { id: string };

    const a = await joinGame(id, A, 'Áron');
    await until(() => latest(a.views, (v) => v.players.length === 1), 'Áron in lobby');
    const b = await joinGame(id, B, 'Bence');
    rooms = [a.room, b.room];
    await until(() => latest(a.views, (v) => v.players.length === 2), 'Bence to appear for Áron');

    // Only the host may start.
    b.room.send('move', { type: 'start' });
    await until(() => b.errors[0], 'start refused for non-host');

    a.room.send('move', { type: 'start' });
    const started = await until(() => latest(a.views, (v) => v.status === 'playing'), 'game start');
    assert.equal('sectorDeck' in started, false, 'the hidden deck must never reach a client');

    // Bence cannot move on Áron's turn.
    const aId = started.you!;
    const bId = started.players.find((p) => p.id !== aId)!.id;
    const bTarget = explorableZones(started, bId)[0]!;
    b.room.send('move', { type: 'explore', q: bTarget.q, r: bTarget.r });
    await until(() => (b.errors.length >= 2 ? b.errors[1] : undefined), 'out-of-turn refusal');
    assert.equal(b.errors[1], 'It is not your turn.');

    // Explore, then place the drawn sector (or discard it if it can't connect).
    const aTarget = explorableZones(started, aId)[0]!;
    a.room.send('move', { type: 'explore', q: aTarget.q, r: aTarget.r });
    const drawn = await until(() => latest(a.views, (v) => v.version > started.version), 'explored tile');
    if (drawn.pending) {
      assert.ok(drawn.pending.rotations.length > 0);
      a.room.send('move', { type: 'placeSector', rotation: drawn.pending.rotations[0], takeControl: true });
    }
    const afterA = await until(() => latest(b.views, (v) => v.activeSeat === 1 && !v.pending), "Bence's turn");
    // Guarded sectors can't be taken until their guards are beaten.
    if (drawn.pending && tile(drawn.pending.tileId).guards.length === 0) {
      assert.equal(afterA.sectors.find((s) => s.q === aTarget.q && s.r === aTarget.r)?.owner, aId);
    }

    // Everyone leaves, then the server goes down.
    await a.room.leave();
    await b.room.leave();
    rooms = [];
    await stopServer(server);
    server = await startServer(dataDir);

    // Bence comes back later and finds the game exactly where it was.
    const b2 = await joinGame(id, B, 'Bence');
    rooms = [b2.room];
    const restored = await until(() => latest(b2.views), 'restored view');
    assert.equal(restored.version, afterA.version);
    assert.equal(restored.activeSeat, 1);
    assert.equal(restored.you, bId);
    assert.ok(!JSON.stringify(restored).includes(B), 'the secret token must never reach a view');

    b2.room.send('move', { type: 'pass' });
    const afterB = await until(() => latest(b2.views, (v) => v.version === restored.version + 1), "Bence's move");
    assert.equal(afterB.activeSeat, 0);
  } finally {
    for (const r of rooms) await r.leave().catch(() => {});
    await stopServer(server);
  }
});

test('contact and host settings APIs check who is asking', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'eclipsed-'));
  const server = await startServer(dataDir);
  const api = (path: string, token: string | null, method = 'GET', body?: unknown) =>
    fetch(`${url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  try {
    const { id } = (await (await api('/api/games', null, 'POST')).json()) as { id: string };
    const a = await joinGame(id, A, 'Áron');
    await until(() => latest(a.views), 'host view');
    await a.room.leave();

    assert.equal((await api('/api/me', null)).status, 401);
    assert.equal((await api('/api/me', A, 'PUT', { email: 'not-an-email' })).status, 400);
    assert.equal((await api('/api/me', A, 'PUT', { email: 'aron@example.com', discordUserId: '123456789012345678' })).status, 200);
    const me = (await (await api('/api/me', A)).json()) as { email: string; discordUserId: string };
    assert.equal(me.email, 'aron@example.com');
    assert.equal(me.discordUserId, '123456789012345678');

    // Only the host sees or changes the game's Discord webhook.
    assert.equal((await api(`/api/games/${id}/settings`, B)).status, 403);
    assert.equal((await api(`/api/games/${id}/settings`, A, 'PUT', { discordWebhookUrl: 'https://evil.example/x' })).status, 400);
    const put = await api(`/api/games/${id}/settings`, A, 'PUT', {
      discordWebhookUrl: 'https://discord.com/api/webhooks/123/abc',
    });
    assert.equal(put.status, 200);
    assert.deepEqual(await (await api(`/api/games/${id}/settings`, A)).json(), { discordWebhookSet: true });
  } finally {
    await stopServer(server);
  }
});

test('bots play their turns on the server, and autopilot finishes the game', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'eclipsed-'));
  const server = await startServer(dataDir);
  let room: Room | null = null;
  try {
    const { id } = (await (await fetch(`${url}/api/games`, { method: 'POST' })).json()) as { id: string };
    const a = await joinGame(id, A, 'Áron');
    room = a.room;
    await until(() => latest(a.views, (v) => v.players.length === 1), 'Áron in lobby');
    a.room.send('move', { type: 'addBot' });
    a.room.send('move', { type: 'addBot' });
    const lobby = await until(() => latest(a.views, (v) => v.players.length === 3), 'two bots');
    assert.ok(lobby.players.slice(1).every((p) => p.bot));
    a.room.send('move', { type: 'start' });
    const started = await until(() => latest(a.views, (v) => v.status === 'playing'), 'start');
    // Áron passes; the bots take their turns until it is his turn again.
    a.room.send('move', { type: 'pass', reactions: false });
    await until(() => latest(a.views, (v) => v.version > started.version + 2 && v.round >= 1 && v.players.filter((p) => p.bot).every((p) => p.passed || v.round > 1)), 'bots to move', 200);
    // Hand the seat over: the computer plays the game to the end.
    a.room.send('move', { type: 'setAutopilot', on: true });
    const done = await until(() => latest(a.views, (v) => v.status === 'finished'), 'the game to end', 1200);
    assert.ok(done.winnerIds.length >= 1);
    assert.deepEqual(a.errors, []);
  } finally {
    await room?.leave();
    await stopServer(server);
  }
});

test('a removed player stays out when their page reconnects, until the host lets them back in', async () => {
  const server = await startServer(await mkdtemp(join(tmpdir(), 'eclipsed-')));
  const rooms: Room[] = [];
  try {
    const { id } = (await (await fetch(`${url}/api/games`, { method: 'POST' })).json()) as { id: string };
    const a = await joinGame(id, A, 'Áron');
    await until(() => latest(a.views, (v) => v.players.length === 1), 'Áron in lobby');
    const b = await joinGame(id, B, 'Bence');
    rooms.push(a.room, b.room);
    const bId = (await until(() => latest(b.views, (v) => v.you !== null), 'Bence in lobby')).you!;

    a.room.send('move', { type: 'kick', playerId: bId });
    await until(() => latest(b.views, (v) => v.you === null && v.removed === true), 'Bence to be told');

    // Opening the page again joins by itself, and must not work now.
    const again = await joinGame(id, B, 'Bence');
    rooms.push(again.room);
    await until(() => again.errors.find((e) => /removed you/.test(e)), 'the refusal');
    assert.equal((await until(() => latest(again.views), 'a view')).players.length, 1);

    a.room.send('move', { type: 'unkick', playerId: bId });
    await until(() => (latest(again.views)?.removed ? undefined : true), 'the ban to lift');
    again.room.send('move', { type: 'join', name: 'Bence' });
    await until(() => latest(a.views, (v) => v.players.length === 2), 'Bence back in');

    // The host leaves, and Bence takes over. Reconnecting without a name only watches.
    a.room.send('move', { type: 'leave' });
    await until(() => latest(again.views, (v) => v.hostId === bId && v.players.length === 1), 'Bence hosting');
    const watching = await joinGame(id, A, '');
    rooms.push(watching.room);
    assert.equal((await until(() => latest(watching.views), 'a view')).you, null);
  } finally {
    for (const r of rooms) await r.leave().catch(() => undefined);
    await stopServer(server);
  }
});
