import { randomBytes, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SCHEMA_VERSION, createGame } from '@eclipsed/rules';
import { playerIdFromHeader } from './identity.js';
import { DISCORD_WEBHOOK_PATTERN } from './notify/channels.js';
import { services } from './services.js';
import { emptyContact, type PushSubscriptionData } from './store.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DISCORD_ID_PATTERN = /^\d{17,20}$/;
const MAX_PUSH_DEVICES = 5;

/** The player behind `Authorization: Bearer <token>`, or a 401. */
function requirePlayer(req: express.Request, res: express.Response): string | null {
  const id = playerIdFromHeader(req.get('authorization'));
  if (!id) res.status(401).json({ error: 'Missing or invalid player token.' });
  return id;
}

function parsePushSubscription(body: unknown): PushSubscriptionData | null {
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (!b || typeof b.endpoint !== 'string' || !b.endpoint.startsWith('https://') || b.endpoint.length > 1000) return null;
  if (typeof b.keys?.p256dh !== 'string' || typeof b.keys?.auth !== 'string') return null;
  return { endpoint: b.endpoint, keys: { p256dh: b.keys.p256dh, auth: b.keys.auth } };
}

const here = dirname(fileURLToPath(import.meta.url));
const defaultClientDir = resolve(here, '../../client/dist');

/** Short, URL-friendly game id, e.g. "k3m9x2qa". */
function newGameId(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
}

export function configureApp(app: express.Application, clientDir = process.env.CLIENT_DIR ?? defaultClientDir) {
  app.use(express.json({ limit: '16kb' }));

  // The client runs on another port during development.
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true, store: services.store.kind });
  });

  app.post('/api/games', async (_req, res, next) => {
    try {
      const game = createGame(newGameId(), randomInt(0, 2 ** 32 - 1));
      await services.store.create(game);
      res.status(201).json({ id: game.id });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/games/:id', async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const game = /^[a-z0-9]+$/.test(id) ? await services.store.load(id) : null;
      if (!game || game.schemaVersion !== SCHEMA_VERSION) {
        res.status(404).json({ error: game ? 'This game was made with an older version.' : 'Game not found.' });
        return;
      }
      res.json({
        id: game.id,
        status: game.status,
        round: game.round,
        players: game.players.map((p) => ({ name: p.name, color: p.color })),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- Notifications -------------------------------------------------------

  app.get('/api/notify/config', (_req, res) => {
    res.json({ ...services.notify.available, pushPublicKey: services.notify.push?.publicKey ?? null });
  });

  /** Your own contact settings. Never shown to other players. */
  app.get('/api/me', async (req, res, next) => {
    try {
      const playerId = requirePlayer(req, res);
      if (!playerId) return;
      const c = (await services.store.getContact(playerId)) ?? emptyContact(playerId);
      res.json({ playerId, email: c.email, discordUserId: c.discordUserId, pushDevices: c.push.length });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/me', async (req, res, next) => {
    try {
      const playerId = requirePlayer(req, res);
      if (!playerId) return;
      const email = String(req.body?.email ?? '').trim();
      const discordUserId = String(req.body?.discordUserId ?? '').trim();
      if (email && (!EMAIL_PATTERN.test(email) || email.length > 200)) {
        res.status(400).json({ error: 'That email address does not look right.' });
        return;
      }
      if (discordUserId && !DISCORD_ID_PATTERN.test(discordUserId)) {
        res.status(400).json({ error: 'A Discord user ID is a long number, like 123456789012345678.' });
        return;
      }
      const c = (await services.store.getContact(playerId)) ?? emptyContact(playerId);
      await services.store.saveContact({ ...c, email: email || null, discordUserId: discordUserId || null });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/me/push', async (req, res, next) => {
    try {
      const playerId = requirePlayer(req, res);
      if (!playerId) return;
      const sub = parsePushSubscription(req.body);
      if (!sub) {
        res.status(400).json({ error: 'Invalid push subscription.' });
        return;
      }
      const c = (await services.store.getContact(playerId)) ?? emptyContact(playerId);
      const push = [...c.push.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-MAX_PUSH_DEVICES);
      await services.store.saveContact({ ...c, push });
      res.json({ ok: true, pushDevices: push.length });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/me/push', async (req, res, next) => {
    try {
      const playerId = requirePlayer(req, res);
      if (!playerId) return;
      const endpoint = String(req.body?.endpoint ?? '');
      const c = (await services.store.getContact(playerId)) ?? emptyContact(playerId);
      const push = c.push.filter((s) => s.endpoint !== endpoint);
      await services.store.saveContact({ ...c, push });
      res.json({ ok: true, pushDevices: push.length });
    } catch (err) {
      next(err);
    }
  });

  /** Send yourself a test message on every private channel you set up. */
  app.post('/api/me/test', async (req, res, next) => {
    try {
      const playerId = requirePlayer(req, res);
      if (!playerId) return;
      const c = await services.store.getContact(playerId);
      const results: Record<string, string> = {};
      const { email, push, publicUrl } = services.notify;
      if (email && c?.email) {
        results.email = await email.send(c.email, 'Eclipsed test', `Notifications work.\n\n${publicUrl}`).then(
          () => 'sent',
          (e: Error) => `failed: ${e.message}`,
        );
      }
      if (push && c?.push.length) {
        const outcomes = await Promise.all(
          c.push.map((s) => push.send(s, { title: 'Eclipsed test', body: 'Notifications work.', url: publicUrl }).catch((e: Error) => `failed: ${e.message}`)),
        );
        results.push = outcomes.join(', ');
      }
      res.json({ results });
    } catch (err) {
      next(err);
    }
  });

  /** Host-only game settings: the Discord webhook. */
  async function requireHost(req: express.Request, res: express.Response) {
    const playerId = requirePlayer(req, res);
    if (!playerId) return null;
    const id = String(req.params.id);
    const game = /^[a-z0-9]+$/.test(id) ? await services.store.load(id) : null;
    if (!game) {
      res.status(404).json({ error: 'Game not found.' });
      return null;
    }
    if (game.hostId !== playerId) {
      res.status(403).json({ error: 'Only the host can change game settings.' });
      return null;
    }
    return game;
  }

  app.get('/api/games/:id/settings', async (req, res, next) => {
    try {
      const game = await requireHost(req, res);
      if (!game) return;
      const settings = await services.store.getGameSettings(game.id);
      res.json({ discordWebhookSet: !!settings?.discordWebhookUrl });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/games/:id/settings', async (req, res, next) => {
    try {
      const game = await requireHost(req, res);
      if (!game) return;
      const url = String(req.body?.discordWebhookUrl ?? '').trim();
      if (url && !DISCORD_WEBHOOK_PATTERN.test(url)) {
        res.status(400).json({ error: 'Paste a Discord webhook URL: https://discord.com/api/webhooks/…' });
        return;
      }
      await services.store.saveGameSettings({ gameId: game.id, discordWebhookUrl: url || null });
      res.json({ ok: true, discordWebhookSet: !!url });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/games/:id/settings/test', async (req, res, next) => {
    try {
      const game = await requireHost(req, res);
      if (!game) return;
      const settings = await services.store.getGameSettings(game.id);
      if (!settings?.discordWebhookUrl) {
        res.status(400).json({ error: 'Set a Discord webhook first.' });
        return;
      }
      await services.notify.discord
        .post(settings.discordWebhookUrl, `Eclipsed is connected. Turns for this game will be posted here.\n${services.notify.publicUrl}/?game=${game.id}`, [])
        .then(
          () => res.json({ ok: true }),
          (e: Error) => res.status(502).json({ error: `Discord said no: ${e.message}` }),
        );
    } catch (err) {
      next(err);
    }
  });

  if (existsSync(clientDir)) {
    app.use(express.static(clientDir, { index: 'index.html', maxAge: '1h' }));
    app.get('/{*path}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/matchmake')) return next();
      res.sendFile(join(clientDir, 'index.html'));
    });
  } else {
    console.log(`[app] no client build at ${clientDir}; serving the API only`);
  }
}
