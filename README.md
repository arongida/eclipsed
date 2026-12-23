# Eclipsed

An online 4X inspired by the board game *Eclipse*, made for playing with friends over days: take your turn when you have a minute, and the game waits for everyone else.

So far: players join from a link and play 8 rounds of exploring, expanding, researching and fighting, with Eclipse's economy; the game survives everyone leaving and the server restarting; and players get told when it's their turn (Discord, email, browser push).

## The lobby

Whoever opens a new game first is its host. The host can **Remove** any player or bot next to their name. Someone who was removed can't rejoin by opening the link again, until the host presses **Let … back in**. Anyone can **Leave game** before it starts and join again with the same link. When the host leaves, the next person in line becomes the host. Once the game has started seats are fixed; the autopilot can play yours.

## Bots and autopilot

To test (or play with fewer friends), the host can **Add a bot** in the lobby, up to 4 seats. Bots get a species nobody has taken and play their own turns on the server, with a short pause between moves so you can follow them (`BOT_DELAY_MS`, default 700). During a game, any player can switch on **Autopilot** under the tools to let the computer play their seat, and switch it off to take over again.

The bot (`packages/rules/src/bot.ts`) gives every action it could take a rough worth in victory points and does the best one. It settles and researches early, refits and builds a fleet, then goes after guards and rivals. It judges a battle by playing it out a couple of dozen times with its own dice (never the game's real ones), gathers ships next to a target before a big attack, walks into sectors left undefended, defends its own (also with reactions), and lets hopeless fleets retreat. It keeps at most one diplomatic partner, turns down weaker neighbours, and never attacks a partner. In the last round it fights for reputation, since ships are worth nothing afterwards. It never spends itself into an upkeep it can't pay if it can help it. Bots only move while someone has the game open; otherwise they carry on when it is next opened. The tests use the same bot to play whole 4-player games after every change.

## How close is it to Eclipse?

New games follow the numbers of **Eclipse: Second Dawn for the Galaxy**: income and upkeep tracks, species starting positions, tech prices and copies, ship parts, sectors, discoveries, Ancients, Guardians and the Galactic Center. Names, descriptions, art and code are our own. What is different on purpose:

- Battles in different sectors are fought side by side instead of one after another, so nobody waits for a fight they aren't in. The rules inside each battle are the board game's: you attack or retreat with each ship type and aim every die.
- Upkeep and colony ships don't need turns; everyone settles theirs at the same time.
- Up to 4 players. Diplomacy can also be switched on with 3.
- The optional modules (warp portals, rift cannons) are left out.

Games started before this (`edition: 1` in the save) keep the numbers they started with; `classic-species.ts`, `classic-tech.ts` and the first tile set exist only for them, and `classic.test.ts` replays a recorded one.

## Species

In the lobby everyone picks a species (each once per game, except the Terran Union):

| Species | Strengths | Weakness |
| --- | --- | --- |
| Terran Union | Trade 2:1, move 3 ships per action (others 2), Starbases | No special powers |
| Vael Concord | 26 money, 3 techs, 2 reputation tiles, more energy in every ship | Only 11 influence discs |
| Hydrel Archive | Research 2 techs per action; Advanced Labs and an advanced planet settled | Little material |
| Sylvan Bloom | Explore 2 sectors per action, 4 colony ships, +1 VP per sector | Slower, smaller ships; population falls without a roll |
| Draco Remnant | Pick from 2 sectors when exploring; Ancients are friends; +1 VP per Ancient left | Can't take what Ancients guard |
| Mechanon Forge | Upgrade 3 parts, Build 3 things, everything cheaper | |
| Kharr Dominion | Starts with a Cruiser, Neutron Bombs and Deflectors; quicker ships; 5 reputation spaces | Trade 4:1 |

All their numbers live in `packages/rules/src/species.ts`.

## How a round plays

- **Actions, one per turn.** Each action has its own space on your board: the influence disc you spend goes from your track onto that space and stays there until the round ends, and every disc off the track raises your upkeep. When you can't (or don't want to) act any more, pass. The first to pass starts the next round.
  - **Explore:** pick an empty zone that a wormhole of one of your sectors points to, and draw a sector from that ring's stack (I inner, II middle, III outer). Turn it so a wormhole meets a wormhole of yours, then place it (and take control with another disc) or discard it. Only some of the outer sectors are in play (5, 8 or 14 for 2, 3 or 4 players), so the galaxy runs out.
  - **Influence:** up to 2 times, put a disc on an uncontrolled sector connected to yours by a wormhole, or take a disc back from one of your sectors. Also readies up to 2 colony ships.
  - **Research:** buy one tech from the shared market with science. Each tech you own in a category (military, grid, nano) makes the next one there cheaper; a track holds 7. The market refills each round from a hidden bag.
  - **Upgrade:** change your interceptor, cruiser and dreadnought designs, placing up to 2 new parts (removing is free). Every design needs enough energy, and a drive unless it's a Starbase.
  - **Build:** up to 2 ships or structures in sectors you control, paid in materials. Orbitals (with the Orbitals tech) add a population square for money or science; Monoliths (with the Monoliths tech) are worth 3 VP at the end. One of each per sector.
  - **Move:** up to 2 times (3 for Terrans), move one ship as far as its drive allows through wormholes. Each hostile ship pins one of yours, and entering a sector with hostile ships ends the move.
- **Passing:** the first to pass gets +2 money and starts the next round. After passing you still get turns as they come round, for **reactions**: Upgrade, Build or Move with one activation (it still uses a disc), or skip. "Pass, no reactions" skips them for the round. The action phase ends the moment the last player passes.
- **Any time in the action phase, not just on your turn:** use colony ships to move population cubes onto planets in your sectors (more cubes off a track = more production), and trade any resource at your species' rate (usually 3:1).
- **Combat, once everyone has passed:** every sector with ships of different sides is a battle, fought by hand on the battle table. All of them run side by side, and the next round starts when the last one is over.
  - Missiles go first, once. Then ship types act in initiative order (the defender wins ties). When yours act you **attack** or **retreat**.
  - A die hits on 6, never on 1, otherwise when roll + computer − the target's shields reaches 6. All dice of a ship type are rolled together, and you choose which ship each one hits; targets are filled in for you to start with. If there is nothing to choose, the game doesn't ask.
  - Retreating ships leave the next time they would act, to a connected sector you control with no enemies in it. Until then they can be shot. If neither side can hurt the other, the attacker has to leave or loses the ships.
  - With more than two sides, the latest arrivals fight first and whoever controls the sector fights last. Damage stays until combat is over.
  - Ships alone in an enemy sector then bomb its population: every point of damage destroys a cube, and you pick which. The cubes return to their owner's track at the end of the round. You may then take an empty sector with a disc.
  - Everyone who fought draws reputation tiles (more for kills, none for showing up if you ran away with everything), keeping the best one, hidden from others.
- **Battle orders** (under the tools, any time) fight for you when you'd rather not: press "Finish on my orders" in a battle, or set them to fight all your battles. They say who your ships shoot, when they retreat, and whether to take empty sectors. Bots and the autopilot use them too. Players are pinged when a battle needs them and they don't have the game open. Every finished battle can be replayed shot by shot. Games started before the numbers were matched to the board game keep their old automatic battles.
- **Upkeep, after combat:** upkeep is paid from money production plus storage. Anyone who can't pay chooses how to cover it: trade science or materials into money, and/or give up sectors of their choice (click them on the map). All short players do this at the same time, and the round waits until nobody is short; players who can pay don't have to do anything. Short players are pinged on Discord, email or push. Someone who can't pay even then is out of the game, as is anyone left without ships and sectors. Then science and materials come in, discs on actions come back and colony ships are readied.
- **Guardians:** Ancients live in some explored sectors, Guardians hold the starting zones nobody uses, and a Center Defense ship guards the Galactic Center. You can't take those sectors until you beat them.
- **Discoveries:** some sectors hide a face-down discovery tile (marked with a gold hex). Exploring an unguarded one hands it to the explorer at once; under guards (always the case for guarded sectors and the Galactic Center) it goes, after combat, to whoever holds the sector once the guards are gone. Each tile is either **used** for its reward (a resource cache, a free tech from the market, a derelict Cruiser, a one-off ancient ship part, an Orbital or a Monolith) or **kept** face down for 2 VP. You decide any time; tiles never decided on count as kept. What a kept tile was stays secret.
- **Rare techs:** one copy each, on top of the usual market. You choose which of your tracks one goes on, and get that track's discount.
- **Relics:** a gem beside a sector's VP. The Relic Key tech pays 5 resources of your choice for every one you hold.
- **Diplomacy (3+ players):** on by default with 4 players, as in the board game; the host can turn it on for 3 or off in the lobby. On your turn, for free, offer relations to a player whose controlled sector touches yours through a wormhole, if neither of you has ships in the other's space and both have a free reputation slot. They accept or decline whenever they like (they get pinged). Accepting swaps ambassadors: each side sends a population cube off its own track (so both produce more), and each ambassador is worth 1 VP but takes a reputation slot. Moving ships into a partner's sector or onto their ships breaks relations: the cubes go home and the aggressor takes the Traitor tile (−2 VP, no new relations).
- **Scoring:** after round 8: the VP of the sectors you control, your reputation tiles, 4+ techs in one category, kept discoveries, Monoliths in your sectors, ambassadors received and your species' bonus, minus 2 for the traitor. A tie goes to whoever has the most resources left.

## Art

Ships, planets and the background are pixel art generated by `tools/art/generate.py` (Pillow + numpy) into `apps/client/public/art/`. Ships are drawn in greys and tinted in each player's colour in the game; engine glows are a separate untinted layer. Edit the script and run `python3 tools/art/generate.py` to change them. The stars are drawn live in three layers (`apps/client/src/Starfield.ts`): they glimmer, and slide by different amounts as the cursor moves, unless the system asks for reduced motion. Everything you need to read (numbers, tracks, buttons) is drawn as plain shapes and text so it stays sharp.

The map zooms with the mouse wheel, a pinch or the + / − buttons, pans by dragging, and **Fit** shows everything again. The panel scrolls when it runs past the screen. On a phone-sized screen the map and the panel take turns, switched by a button in the corner that lights up when it's your turn.

Hover over any sector to see who holds it, its planets (and which tech an advanced one needs), structures, a waiting discovery, and every fleet there with its initiative, hull, targeting, shields and guns. When a game ends, a summary shows the winner, everyone's VP round by round as a chart, where the points came from, and a few highlights; it can be reopened from the panel.

Sound effects are synthesised in the browser with the Web Audio API (`apps/client/src/sound.ts`), so there are no audio files: a chime for your turn and each new round, clicks, cubes and discs landing, ships warping and being built, discoveries, and lasers, hits and explosions in battle replays. **Mute effects** under the tools turns them off, remembered per browser.

The background music is original too: three slow synth pieces, composed and rendered by `python3 tools/music/generate.py` (numpy, scipy and ffmpeg) into `apps/client/public/music/`. Chords, tunes and instruments are all written out in that script. The game plays them in a shuffled order with a pause in between, starting at the first click, and stops while the tab is hidden. **Mute music** turns them off separately from the effects.

Changes animate so you can follow them: cubes fly between your population tracks and planets, influence discs between your track and sectors, ships glide along their moves, resource changes float up by your storage, and a banner marks your turn, a new round or an upkeep you have to settle. The research market is colour-coded by branch (military red, grid green, nano blue) with your track and discounts; the shipyard shows each design's stats and energy and lets you click a slot, then a part.

The tile set, techs, ship parts and all numbers live in `packages/rules/src/tiles.ts`, `economy.ts`, `tech.ts` and `ships.ts`.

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
- **Players** are identified by a random secret token kept in the browser's localStorage, so you get your seat back when you return. Other players only ever see a hash of it, so they can't play as you. Real accounts come later.

## Turn notifications

Open **Notifications** in the game's side panel.

| Channel | Who sets it up | When it fires |
|---|---|---|
| **Discord** | The host pastes a channel webhook URL for the game. Each player can add their Discord user ID to be @mentioned. | Every turn (and reaction turn), upkeep you have to settle, battles that need you while you're away, offers of diplomatic relations, and game over, in that channel. |
| **Email** | Each player adds their address. | The same events, only while you don't have the game open. |
| **Browser push** | Each player clicks "Turn on for this browser" (once per device). | Same as email. Works with every tab closed. |

Discord works out of the box. Email and push switch on when the server has these settings:

```sh
# Email: any SMTP provider. Example for Resend (the username is literally "resend"):
SMTP_URL=smtps://resend:YOUR_API_KEY@smtp.resend.com:465
EMAIL_FROM="Eclipsed <turns@your-domain.com>"   # most providers want this domain verified

# Browser push: generate a key pair once and keep it (changing it breaks existing subscriptions)
npm run vapid -w @eclipsed/server
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:you@example.com

# The address players open; used for links in messages
PUBLIC_URL=https://eclipsed.fly.dev
```

Locally, put them in a `.env` file in the repo root (copy `.env.example`); the server reads it at startup and git ignores it. Values set in the shell win over the file. On Fly.io, use `fly secrets set` instead. Browser push needs https or `localhost`; on iPhone it only works after adding the page to the home screen.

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

Runs the rules tests; an end-to-end test where two players join over WebSockets, take turns, everyone leaves, the server restarts, and the game carries on; and notification tests, including real SMTP and encrypted web push against local stand-ins. To run it against Postgres:

```sh
TEST_DATABASE_URL=postgres://postgres@localhost:5432/eclipsed_test npm test
```

## Deploy to Fly.io

One-time setup, with [flyctl](https://fly.io/docs/flyctl/install/) installed and logged in:

```sh
fly launch --no-deploy --copy-config      # uses fly.toml; pick another app name if "eclipsed" is taken
fly mpg create                            # Managed Postgres: choose the Developer plan and region fra
fly mpg attach <cluster-id> -a eclipsed   # sets DATABASE_URL as a secret on the app
fly secrets set PUBLIC_URL=https://eclipsed.fly.dev \
  VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com \
  SMTP_URL=... EMAIL_FROM="Eclipsed <turns@your-domain.com>"   # optional: see Turn notifications
fly deploy --ha=false
```

After that, every push to `main` deploys itself: GitHub Actions (`.github/workflows/ci.yml`) typechecks, builds and runs all tests, also against a real Postgres, and ships to Fly only if they pass. Pull requests are tested but not deployed. It needs a deploy token once:

```sh
fly tokens create deploy -x 999999h -a eclipsed   # copy the whole line, including "FlyV1 "
gh secret set FLY_API_TOKEN -R arongida/eclipsed  # paste it (or: repo Settings > Secrets and variables > Actions)
```

`fly deploy --ha=false` still works by hand. Players see "Reconnecting…" for a few seconds during a deploy and then carry on.

Keep the app on **one machine** (`--ha=false`). Colyseus keeps open rooms in memory, so two machines would each think they own the same game. The machine stops when nobody is connected and starts again on the next visit; games are safe in Postgres either way.

If the connection drops (a sleeping laptop, a phone in the background, a new deploy), the page shows "Reconnecting…" and rejoins by itself.

To run the server tests against a real Postgres as well: `TEST_DATABASE_URL=postgres://... npm test -w @eclipsed/server`.

## Roadmap

1. **Skeleton:** rooms, turns, saving, restart-safe. ✅
2. **Turn notifications:** Discord channel webhook with @mentions, email, browser push. ✅
3. **Galaxy & economy:** ringed sector stacks, wormholes, influence discs, upkeep, population tracks, colony ships, trade. ✅
4. **Ships & combat:** research, blueprints, build/move, combat on the server with an animated replay, Ancients and Guardians, reputation. ✅
5. **Full round loop:** reactions, first-pass bonus, upkeep and cleanup, final scores with tiebreak. ✅
6. **Depth & polish:** pixel art ✅, discoveries, Orbitals and Monoliths ✅, animated board feedback ✅, species ✅, rare techs ✅, diplomacy ✅, bots that fight ✅, battle orders ✅, battles by hand ✅, sound ✅.

Ideas after that: sharper text on high-density phone screens, more species and rare techs.

*Eclipse* is a board game by Lautapelit.fi. This is an unofficial fan project and uses none of its art or text.
