import './env.js';
import { defineRoom, defineServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { configureApp } from './app.js';
import { GameRoom } from './GameRoom.js';
import { services } from './services.js';

const port = Number(process.env.PORT ?? 2567);

const server = defineServer({
  // One room per game id: joining "game" with a gameId reuses that game's room or rebuilds it from the store.
  rooms: {
    game: defineRoom(GameRoom).filterBy(['gameId']),
  },
  transport: new WebSocketTransport(),
  greet: false,
  beforeListen: async () => {
    await services.store.init();
  },
  express: (app) => configureApp(app),
});

server.onShutdown(async () => {
  await services.store.close();
});

await server.listen(port, '0.0.0.0');
console.log(`[server] listening on :${port} (store: ${services.store.kind})`);
