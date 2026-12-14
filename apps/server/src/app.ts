import { randomBytes, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createGame } from '@eclipsed/rules';
import { services } from './services.js';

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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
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
      if (!game) {
        res.status(404).json({ error: 'Game not found.' });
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
