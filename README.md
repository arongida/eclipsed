# Eclipsed

An online 4X inspired by the board game *Eclipse*, made for playing with friends over days: take your turn when you have a minute, and the game waits for everyone else.

This is roadmap step 1, the skeleton: players join from a link, take turns exploring a hex galaxy over 8 rounds, and the game survives everyone leaving and the server restarting.

## How it fits together

```
packages/rules   Pure TypeScript game rules: applyMove(state, playerId, move) -> new state.
                 Shared by client and server. No Phaser, no network, easy to test.
apps/server      Colyseus server. Checks every move with the rules, saves after every move,
                 sends each player only what they may see. Also serves the built client.
apps/client      Phaser 4 + Vite. Draws the latest view and sends moves.
```

- **The server owns the game.** Clients send moves; the server runs them through `@eclipsed/rules`, saves, and sends every player a fresh view. Secret things (the face-down sector deck, the random seed) never leave the server: see `viewFor()`.
- **Async by design.** A Colyseus room is only a cache of a game somebody has open. Every move is saved to the store first; the room closes when the last player leaves, and the next visit rebuilds it from the store.
- **Store:** Postgres when `DATABASE_URL` is set (Fly Managed Postgres in production), otherwise JSON files in `DATA_DIR` (default `.data/games`) for local development.
- **Players** are identified by a random id kept in the browser's localStorage, so you get your seat back when you return. Real accounts come later.

## Run it locally

Needs Node 22+.

```sh
npm install
npm run dev
```

This starts the rules compiler, the server on http://localhost:2567 and the client on http://localhost:5173.

Open http://localhost:5173, enter a name and create a game. To play a second player from another tab in the same browser, add `&as=b` to the game link (any word works). Tabs share localStorage, and `as` gives each tab its own player.

## Tests

```sh
npm test
```

Runs the rules tests and an end-to-end test where two players join over WebSockets, take turns, everyone leaves, the server restarts, and the game carries on. To run it against Postgres:

```sh
TEST_DATABASE_URL=postgres://postgres@localhost:5432/eclipsed_test npm test
```

## Deploy to Fly.io

One-time setup, with [flyctl](https://fly.io/docs/flyctl/install/) installed and logged in:

```sh
fly launch --no-deploy --copy-config      # uses fly.toml; pick another app name if "eclipsed" is taken
fly mpg create                            # Managed Postgres: choose the Developer plan and region fra
fly mpg attach <cluster-id> -a eclipsed   # sets DATABASE_URL as a secret on the app
fly deploy --ha=false
```

After that, `fly deploy` ships a new version.

Keep the app on **one machine** (`--ha=false`). Colyseus keeps open rooms in memory, so two machines would each think they own the same game. The machine stops when nobody is connected and starts again on the next visit; games are safe in Postgres either way.

## Roadmap

1. **Skeleton** (this): rooms, turns, saving, restart-safe. ✅
2. **Turn notifications:** Discord bot, email, browser push.
3. **Galaxy & economy:** real sector tiles, influence discs, upkeep, population tracks.
4. **Ships & combat:** research, blueprints, build/move, combat on the server with an animated replay.
5. **Full round loop:** reactions, upkeep and cleanup, scoring.
6. **Depth & polish:** alien species, rare techs, diplomacy, discoveries, art.

*Eclipse* is a board game by Lautapelit.fi. This is an unofficial fan project and uses none of its art or text.
