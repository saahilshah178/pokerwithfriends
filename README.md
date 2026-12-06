# Poker with Friends

Private poker tables for you and your friends: Texas Hold'em and eleven other games built on it. Create a room, share the link, play. No accounts and nothing to install.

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

- The game: Texas Hold'em, another game, or a mix that changes every hand, for the whole session or only for the next N hands (see [Games](#games)). No-limit or pot-limit betting.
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

## Games

The host picks the game before creating the table, in the settings, or from the game badge in the top bar ("play the next 10 hands as Omaha"). A change starts with the next deal. With a hand count the table goes back to no-limit Texas Hold'em by itself when the count is used up. With several games chosen the table deals them in turn, one hand each. Every game shows its rules at the table, and the bots play all of them.

| Game | What is different from Texas Hold'em |
| --- | --- |
| Texas Hold'em | Two hole cards, five on the board. |
| Omaha | Four hole cards. A hand uses exactly two of them and exactly three from the board. |
| Crazy Pineapple | Three hole cards. Everyone throws one away after the flop betting. |
| Red River | A red river card (heart or diamond) is followed by another community card and another betting round, up to three extra cards. |
| Irish Poker | Four hole cards. Everyone throws two away after the flop betting, then it is Hold'em. |
| Face-Up Hold'em | Before the first bet everyone picks one hole card to turn face up for the whole hand. |
| Hollywood Hold'em | Before the first bet everyone may shuffle both hole cards back into the deck and get two new ones, for a fee into the pot that the host sets (1 big blind by default, or free). |
| Pineapple | Three hole cards. Everyone throws one away before the flop. |
| Lazy Pineapple | Three hole cards kept to the end. A hand uses at most two of them. |
| Big O | Omaha with five hole cards. At most nine players. |
| Short Deck | 36 cards (no 2–5). A flush beats a full house and A-6-7-8-9 is a straight. |
| Double Board | Two boards are dealt and each one wins half of every pot. |

Discards, face-up cards and redraws are chosen by everyone at the same time, stay hidden until all are in, and fall back to a default when the timer runs out. Running it twice is offered wherever the game and the remaining deck allow it (not in Red River or Double Board). The 7-2 bounty applies to the two-card games played with a full deck.

## How it is built

```
packages/shared   Wire contract, settings, blind schedule, and all game logic
  src/variants.ts   Every game as data (hole cards, discards, deck, boards …) and in words
  src/engine        One hand of any game as a pure state machine (evaluator, side pots, choice phases, run it twice …)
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

Every game in turn, or a run of some of them with pot-limit betting:

```bash
node scripts/sim.mjs --players 3 --bots 3 --hands 24 --variants all
```

```bash
node scripts/sim.mjs --variants omaha,irish --variant-hands 10 --bet-limit potLimit
```

Browser test with real pages (needs Playwright available on the machine, plus both dev servers running):

```bash
node e2e/play.cjs --players 3 --hands 3
```

```bash
node e2e/play.cjs --game "Irish Poker" --hands 3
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
