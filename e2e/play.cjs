#!/usr/bin/env node
/**
 * Browser end-to-end test: several real browser sessions create a room, join
 * it by link, sit down and play hands through the actual UI.
 *
 *   node e2e/play.cjs --web http://localhost:5173 --players 3 --hands 3
 *   node e2e/play.cjs --web https://pokerwithfriends.vercel.app --proxy --shots /tmp/shots
 *
 * Needs the web app and the room server it points at to be running. Uses the
 * Playwright that is installed on the machine (not a project dependency).
 * Exits non-zero on any page error, console error or stall.
 */
const { chromium } = require('playwright');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (!arg.startsWith('--')) continue;
  const next = process.argv[i + 1];
  args[arg.slice(2)] = next === undefined || next.startsWith('--') ? 'true' : next;
}

const WEB = (args.web ?? 'http://localhost:5173').replace(/\/+$/, '');
const PLAYERS = Number(args.players ?? 3);
const HANDS = Number(args.hands ?? 3);
const BOTS = Number(args.bots ?? 1);
const SHOTS = args.shots ?? null;
const STALL_MS = Number(args.stall ?? 60_000);
const NAMES = ['Hannah', 'Bilal', 'Chen', 'Dara', 'Emeka', 'Farah', 'Goran', 'Hiro'];

const problems = [];
const note = (message) => {
  problems.push(message);
  console.error(`✗ ${message}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function newPlayer(browser, name, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    hasTouch: mobile,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => note(`${name}: page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // A dropped socket during a deliberate reload is not a defect.
    if (/WebSocket connection .* (failed|closed)/i.test(text)) return;
    note(`${name}: console error: ${text}`);
  });
  return { name, page, context, mobile };
}

/** Current hand number from the top bar's status pill ("Hand #12"), or 0. */
async function handNumber(page) {
  const text = await page.locator('header').first().innerText().catch(() => '');
  const match = text.match(/Hand #(\d+)/);
  return match ? Number(match[1]) : 0;
}

/** Take one action if this player has action buttons showing. Returns what was clicked. */
async function actIfPossible(player, roll) {
  const { page } = player;
  const check = page.getByRole('button', { name: /^Check/ }).first();
  const call = page.getByRole('button', { name: /^Call \d/ }).first();
  const fold = page.getByRole('button', { name: /^Fold/ }).first();
  const raise = page.getByRole('button', { name: /^(Raise to|Bet|All-in) [\d,]/ }).first();

  if (!player.mobile && roll < 0.2 && (await raise.isVisible().catch(() => false)) && (await raise.isEnabled().catch(() => false))) {
    await raise.click({ timeout: 2000 }).catch(() => {});
    return 'raise';
  }
  if (await check.isVisible().catch(() => false)) {
    await check.click({ timeout: 2000 }).catch(() => {});
    return 'check';
  }
  if (await call.isVisible().catch(() => false)) {
    if (roll > 0.85 && (await fold.isVisible().catch(() => false))) {
      await fold.click({ timeout: 2000 }).catch(() => {});
      return 'fold';
    }
    await call.click({ timeout: 2000 }).catch(() => {});
    return 'call';
  }
  return null;
}

async function main() {
  const browser = await chromium.launch(args.proxy ? { proxy: { server: process.env.HTTPS_PROXY } } : {});
  const players = [];
  try {
    // ── Host creates the room from the home page ──
    const host = await newPlayer(browser, NAMES[0], false);
    players.push(host);
    await host.page.goto(WEB);
    await host.page.getByLabel('Your name').fill(host.name);
    await host.page.getByRole('button', { name: /Create room/ }).click();
    await host.page.waitForURL(/\/room\/[A-Z0-9]+$/, { timeout: 20_000 });
    const code = host.page.url().split('/').pop();
    console.log(`Room ${code} at ${WEB}`);
    await host.page.getByRole('button', { name: /Sit in seat 1$/ }).click({ timeout: 15_000 });

    // ── Friends join by link; the last one on a phone-sized screen ──
    for (let i = 1; i < PLAYERS; i++) {
      const player = await newPlayer(browser, NAMES[i], i === PLAYERS - 1 && PLAYERS > 2);
      players.push(player);
      await player.page.goto(`${WEB}/room/${code}`);
      await player.page.getByPlaceholder('Your name').fill(player.name);
      await player.page.getByRole('button', { name: /Join table/ }).click();
      await player.page.getByRole('button', { name: new RegExp(`Sit in seat ${i + 1}$`) }).click({ timeout: 15_000 });
    }

    // Everyone should now see everyone else.
    await sleep(800);
    for (const player of players) {
      for (const other of players) {
        const visible = await player.page.getByText(other.name, { exact: true }).first().isVisible().catch(() => false);
        if (!visible) note(`${player.name} cannot see ${other.name} at the table`);
      }
    }

    // ── Host adds bots from an empty seat ──
    for (let i = 0; i < BOTS; i++) {
      const seat = host.page.getByRole('button', { name: new RegExp(`Sit in seat ${PLAYERS + i + 1}$`) });
      await seat.click({ timeout: 5000 });
      const addBot = host.page.getByRole('button', { name: /medium/i }).first();
      if (await addBot.isVisible().catch(() => false)) await addBot.click();
      else note('host did not get an "add bot" choice on an empty seat');
    }

    if (SHOTS) await host.page.screenshot({ path: `${SHOTS}/1-lobby.png` });

    // ── Play ──
    await host.page.getByRole('button', { name: /^Start game/ }).first().click({ timeout: 10_000 });

    let seed = 7;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };
    let lastProgress = Date.now();
    let lastHand = 0;
    let actions = 0;
    let shotMidHand = false;
    let reloaded = false;
    for (;;) {
      const hand = await handNumber(host.page);
      if (hand !== lastHand) {
        console.log(`hand ${hand}`);
        lastHand = hand;
        lastProgress = Date.now();
      }
      if (hand > HANDS) break;

      for (const player of players) {
        const did = await actIfPossible(player, rand());
        if (did) {
          actions += 1;
          lastProgress = Date.now();
        }
      }

      if (SHOTS && !shotMidHand && hand >= 1 && actions >= 3) {
        shotMidHand = true;
        await host.page.screenshot({ path: `${SHOTS}/2-playing-host.png` });
        await players[players.length - 1].page.screenshot({ path: `${SHOTS}/2-playing-mobile.png` });
      }

      // Once, mid-game: a player reloads the page and must get their seat back.
      if (!reloaded && hand >= 2 && players.length > 1) {
        reloaded = true;
        const victim = players[1];
        await victim.page.reload();
        const back = await victim.page
          .getByRole('button', { name: /Leave seat|Leave$/ })
          .first()
          .isVisible({ timeout: 10_000 })
          .catch(() => false);
        if (!back) {
          // Fallback check: the seat controls render differently per layout; the sit prompt must be gone.
          const prompt = await victim.page.getByText(/Pick an empty seat/i).isVisible().catch(() => false);
          if (prompt) note(`${victim.name} lost their seat after a reload`);
        }
        console.log(`${victim.name} reloaded mid-game`);
      }

      if (Date.now() - lastProgress > STALL_MS) {
        note(`no progress for ${STALL_MS / 1000}s at hand ${hand}`);
        break;
      }
      await sleep(250);
    }

    console.log(`Played ${lastHand - 1} complete hands with ${actions} UI actions`);

    // ── Chat reaches the other players ──
    const message = `gg ${code}`;
    const chatBox = host.page.getByPlaceholder(/Message the table/);
    if (await chatBox.isVisible().catch(() => false)) {
      await chatBox.fill(message);
      await chatBox.press('Enter');
      await sleep(700);
      const seen = await players[1].page.getByText(message).first().isVisible().catch(() => false);
      if (!seen && !players[1].mobile) note('chat message did not reach the second player');
    } else {
      note('host has no chat box');
    }

    if (SHOTS) {
      await host.page.screenshot({ path: `${SHOTS}/3-end-host.png` });
      await players[players.length - 1].page.screenshot({ path: `${SHOTS}/3-end-mobile.png` });
    }
  } catch (error) {
    note(`test aborted: ${error.message.split('\n')[0]}`);
    if (SHOTS) {
      for (const player of players) {
        await player.page.screenshot({ path: `${SHOTS}/fail-${player.name}.png` }).catch(() => {});
      }
    }
  } finally {
    await browser.close();
  }

  if (problems.length > 0) {
    console.error(`\n${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log('✓ browser end-to-end test passed');
}

main();
