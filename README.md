# Poker with Friends

Private No-Limit Texas Hold'em tables for you and your friends. Create a room, share the link, play. No accounts and nothing to install.

Live at **https://pokerwithfriends.vercel.app**

## What it does

**For everyone**

- Join by link or six-character code, pick a seat, play from a laptop or a phone.
- Your seat and chips survive a refresh or a dropped connection.
- Fold / check / call / raise with a slider, pot-fraction presets, pre-actions and hotkeys (F, C, R, Enter, T).
- Chat with private whispers to one player, quick reactions, sounds, four-colour deck, felt and card-back themes, amounts in chips or big blinds.
- Seats are in the same place for everyone: the seat you click is the seat you get.
- Ledger with settle-up, and, when the host turns them on, hand history with a step-through replay and per-player stats (VPIP, PFR, aggression, showdown numbers).

**For the host only** (players cannot change any of this)

- Starting stack, seats (2–10), small blind, big blind, ante (classic or big-blind ante).
- Blind increases: every N hands, orbits or minutes, growing by a multiplier for ever, or following a custom level list. Jump to any level by hand.
- Turn timer per decision (or no limit), time chips per player (default 2 for the whole game) and how many seconds each one adds.
- Seat approval, tournament-style sit-out, and restocks: a busted player waits until the host restocks them with one click (or restocks are off and it is an elimination game). Players can never rebuy by themselves.
- Run it twice, rabbit hunt, 7-2 bounty, auto-muck, showing cards, all-in equity.
- Pause, pause after this hand, end game with final standings, new game.
- Per player: restock, remove, set stack, sit out, set time chips, move seat, hand over the host role.
- Whether the table keeps player stats and hand history, and whether players may whisper.
- Bots at three levels to fill seats.

With restocks off the game is an elimination game: it ends by itself when one player has all the chips and shows the finishing order.

Names are fixed once a player has joined a table.

## How it is built

```
packages/shared   Wire contract, settings, blind schedule, and all game logic
  src/engine        One hand of Hold'em as a pure state machine (evaluator, side pots, run it twice …)
  src/room          The whole table: seats, timers, blinds, host commands, ledger, history, views
  src/bots          Bot decisions
apps/server       Cloudflare Worker + one Durable Object per room (WebSockets, storage, alarms)
apps/web          React + Vite client, deployed to Vercel
scripts/          Simulated players and requirement checks that run against a live server
e2e/              Browser end-to-end test
```

The server is authoritative. After every change it sends each connection its own snapshot of the table, so hidden cards never leave the server. The game logic does no I/O: the Durable Object feeds it messages and timer wake-ups, sends what it emits and stores its snapshot, which lets a room sleep when idle and resume exactly where it was.

## Run it locally

```bash
npm install
```

```bash
npm run dev:server
```

```bash
npm run dev:web
```

Then open http://localhost:5173. The web app talks to the server at `VITE_SERVER_URL` (see `apps/web/.env.development`).

## Test

```bash
npm test
```

```bash
npm run typecheck
```

Against a running server (local by default, or pass `--server`):

```bash
node scripts/check-host-controls.mjs
```

```bash
node scripts/sim.mjs --players 5 --bots 2 --hands 20
```

Browser test with real pages (needs Playwright available on the machine, plus both dev servers running):

```bash
node e2e/play.cjs --players 3 --hands 3
```

```bash
node e2e/host-tools.cjs
```

## Deploy

**Web.** The Vercel project is connected to this repository: every push to `main` deploys to https://pokerwithfriends.vercel.app. `apps/web/.env.production` holds the public URL of the room server.

**Room server.** Deployed with Wrangler to Cloudflare Workers. It needs a Cloudflare API token with the "Edit Cloudflare Workers" permissions in `CLOUDFLARE_API_TOKEN`:

```bash
npm run deploy:server
```

Deploy the server before the web app whenever the wire protocol changes.
