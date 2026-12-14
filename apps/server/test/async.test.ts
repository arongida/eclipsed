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
import { explorableSectors, type PlayerView } from '@eclipsed/rules';

const port = 2600 + Math.floor(Math.random() * 300);
const url = `http://127.0.0.1:${port}`;

async function startServer(dataDir: string): Promise<ChildProcess> {
  const env = { ...process.env, PORT: String(port), DATA_DIR: dataDir } as NodeJS.ProcessEnv;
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
async function joinGame(gameId: string, playerId: string, name: string) {
  const room = await new Client(url).joinOrCreate('game', { gameId, playerId, name });
  const views: PlayerView[] = [];
  const errors: string[] = [];
  room.onMessage('view', (v: PlayerView) => views.push(v));
  room.onMessage('error', (e: { message: string }) => errors.push(e.message));
  return { room, views, errors };
}

async function until<T>(get: () => T | undefined, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = get();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

const latest = (views: PlayerView[], pred: (v: PlayerView) => boolean = () => true) =>
  views.findLast((v) => pred(v));

test('a game survives everyone leaving and a server restart', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'eclipsed-'));
  let server = await startServer(dataDir);
  let rooms: Room[] = [];
  try {
    const { id } = (await (await fetch(`${url}/api/games`, { method: 'POST' })).json()) as { id: string };

    const a = await joinGame(id, 'player-aaaa', 'Áron');
    await until(() => latest(a.views, (v) => v.players.length === 1), 'Áron in lobby');
    const b = await joinGame(id, 'player-bbbb', 'Bence');
    rooms = [a.room, b.room];
    await until(() => latest(a.views, (v) => v.players.length === 2), 'Bence to appear for Áron');

    // Only the host may start.
    b.room.send('move', { type: 'start' });
    await until(() => b.errors[0], 'start refused for non-host');

    a.room.send('move', { type: 'start' });
    const started = await until(() => latest(a.views, (v) => v.status === 'playing'), 'game start');
    assert.equal('sectorDeck' in started, false, 'the hidden deck must never reach a client');

    // Bence cannot move on Áron's turn.
    const bTarget = explorableSectors(started, 'player-bbbb')[0]!;
    b.room.send('move', { type: 'explore', q: bTarget.q, r: bTarget.r });
    await until(() => (b.errors.length >= 2 ? b.errors[1] : undefined), 'out-of-turn refusal');
    assert.equal(b.errors[1], 'It is not your turn.');

    const aTarget = explorableSectors(started, 'player-aaaa')[0]!;
    a.room.send('move', { type: 'explore', q: aTarget.q, r: aTarget.r });
    const afterA = await until(() => latest(b.views, (v) => v.activeSeat === 1), "Bence's turn");
    assert.equal(afterA.sectors.find((s) => s.q === aTarget.q && s.r === aTarget.r)?.owner, 'player-aaaa');

    // Everyone leaves, then the server goes down.
    await a.room.leave();
    await b.room.leave();
    rooms = [];
    await stopServer(server);
    server = await startServer(dataDir);

    // Bence comes back later and finds the game exactly where it was.
    const b2 = await joinGame(id, 'player-bbbb', 'Bence');
    rooms = [b2.room];
    const restored = await until(() => latest(b2.views), 'restored view');
    assert.equal(restored.version, afterA.version);
    assert.equal(restored.activeSeat, 1);
    assert.equal(restored.you, 'player-bbbb');

    const next = explorableSectors(restored, 'player-bbbb')[0]!;
    b2.room.send('move', { type: 'explore', q: next.q, r: next.r });
    const afterB = await until(() => latest(b2.views, (v) => v.version === restored.version + 1), "Bence's move");
    assert.equal(afterB.activeSeat, 0);
  } finally {
    for (const r of rooms) await r.leave().catch(() => {});
    await stopServer(server);
  }
});
