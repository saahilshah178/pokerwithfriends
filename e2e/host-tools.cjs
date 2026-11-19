#!/usr/bin/env node
/**
 * Browser test for the host's tools, through the real UI:
 *   - a busted player is never reloaded automatically and has no rebuy button;
 *     the host restocks them with the button next to their seat
 *   - there is no log tab and no way to rename yourself
 *   - the host can turn the Stats and Hands tabs off for everyone
 *   - the seat you click is the spot you occupy, the same for every viewer
 *
 *   node e2e/host-tools.cjs --web http://localhost:5173 --server http://localhost:8787
 *   node e2e/host-tools.cjs --web https://pokerwithfriends.vercel.app \
 *     --server https://pokerwithfriends.saahilshah.workers.dev --proxy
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
const SERVER = (args.server ?? 'http://localhost:8787').replace(/\/+$/, '');
const SHOTS = args.shots ?? null;

const problems = [];
const check = (ok, message) => {
  console.log(`${ok ? '✓' : '✗'} ${message}`);
  if (!ok) problems.push(message);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await sleep(200);
  }
  return false;
}

async function main() {
  const browser = await chromium.launch(args.proxy ? { proxy: { server: process.env.HTTPS_PROXY } } : {});
  const pages = [];
  try {
    const watch = (page, name) => {
      page.on('pageerror', (error) => check(false, `${name}: page error: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error' && !/WebSocket connection/i.test(message.text())) {
          check(false, `${name}: console error: ${message.text()}`);
        }
      });
      pages.push(page);
      return page;
    };

    // Short stacks so somebody busts within a hand or two.
    const hostContext = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const host = watch(await hostContext.newPage(), 'host');
    await host.goto(WEB);
    await host.getByLabel('Your name').fill('Hosty');
    await host.getByRole('button', { name: /^Create/ }).click();
    await host.waitForURL(/\/room\/[A-Z0-9]+$/, { timeout: 20_000 });
    const code = host.url().split('/').pop();
    console.log(`Table ${code} at ${WEB} (server ${SERVER})\n`);
    await host.getByRole('button', { name: /Sit in seat 1$/ }).click({ timeout: 15_000 });

    const guestContext = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const guest = watch(await guestContext.newPage(), 'guest');
    await guest.goto(`${WEB}/room/${code}`);
    await guest.getByPlaceholder('Your name').fill('Guesty');
    await guest.getByRole('button', { name: /Join table/ }).click();

    // ── The seat you click is the seat you get, and nobody else moves ──
    const centre = async (locator) => {
      const box = await locator.first().boundingBox();
      return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    };
    const apart = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : Number.POSITIVE_INFINITY);
    const target = guest.getByRole('button', { name: /Sit in seat 5$/ });
    await target.waitFor({ timeout: 15_000 });
    const clicked = await centre(target);
    const hostSeenByGuestBefore = await centre(guest.getByRole('button', { name: /^Hosty, / }));
    const hostOwnBefore = await centre(host.getByRole('button', { name: /^Hosty, / }));
    await target.click();
    const mine = guest.getByRole('button', { name: /^Guesty, / });
    await mine.waitFor({ timeout: 10_000 });
    await sleep(600);
    const landed = await centre(mine);
    check(apart(clicked, landed) < 80, `clicking seat 5 seats you at that spot (moved ${Math.round(apart(clicked, landed))}px)`);
    check(
      apart(hostSeenByGuestBefore, await centre(guest.getByRole('button', { name: /^Hosty, / }))) < 5,
      'the other players stay where they were when you sit down',
    );
    const guestSeenByHost = await centre(host.getByRole('button', { name: /^Guesty, / }));
    check(apart(landed, guestSeenByHost) < 80, 'the host sees you in that same spot');
    check(apart(hostOwnBefore, await centre(host.getByRole('button', { name: /^Hosty, / }))) < 5, "the host's own seat does not move either");

    // ── The panel has no log and offers no rename ──
    const tabs = await host.getByRole('tab').allInnerTexts();
    check(!tabs.some((t) => /log/i.test(t)), `there is no Log tab (tabs: ${tabs.map((t) => t.trim()).join(', ')})`);
    await guest.getByRole('tab', { name: /Players/ }).click();
    await sleep(300);
    const renameControls =
      (await guest.getByRole('button', { name: /rename|change name|edit name/i }).count()) +
      (await guest.getByRole('textbox', { name: /name/i }).count());
    check(renameControls === 0, 'a player has no control for renaming themselves');

    // ── Host turns stats and hand history off; the tabs disappear for the guest ──
    check((await guest.getByRole('tab', { name: 'Stats' }).count()) === 1, 'the Stats tab is there by default');
    await host.getByRole('button', { name: 'Game settings' }).click();
    const dialog = host.getByRole('dialog');
    await dialog.locator('#set-startingStack').fill('40');
    await dialog.locator('#set-nextHandDelaySec').fill('1');
    await dialog.getByRole('switch', { name: /Player stats/ }).click();
    await dialog.getByRole('switch', { name: /Hand history/ }).click();
    await dialog.getByRole('button', { name: /Save changes/ }).click();
    const tabsGone = await waitFor(
      async () => (await guest.getByRole('tab', { name: 'Stats' }).count()) === 0 && (await guest.getByRole('tab', { name: 'Hands' }).count()) === 0,
      5000,
    );
    check(tabsGone, 'turning stats and hand history off removes both tabs for the guest');

    // ── Play all-in until someone busts ──
    await host.getByRole('button', { name: /^Start game/ }).first().click({ timeout: 10_000 });
    const restock = host.getByRole('button', { name: /^Restock/ });
    const shove = async (page) => {
      for (const name of [/^All-in/, /^Call/, /^Check/]) {
        const button = page.getByRole('button', { name }).first();
        if ((await button.isVisible().catch(() => false)) && (await button.isEnabled().catch(() => false))) {
          await button.click({ timeout: 1500 }).catch(() => {});
          return;
        }
      }
      // With a short stack the raise control may need the all-in preset first.
      const preset = page.getByRole('button', { name: /^All-in$/ }).first();
      if (await preset.isVisible().catch(() => false)) await preset.click({ timeout: 1500 }).catch(() => {});
    };
    const busted = await waitFor(async () => {
      if ((await restock.count()) > 0) return true;
      await shove(host);
      await shove(guest);
      return false;
    }, 120_000);
    check(busted, 'someone busts and the host gets a Restock button next to their seat');
    if (!busted) throw new Error('nobody busted in time');
    if (SHOTS) await host.screenshot({ path: `${SHOTS}/restock-host.png` });

    const label = await restock.first().getAttribute('aria-label');
    const loserIsGuest = /Guesty/.test(label ?? '');
    const loser = loserIsGuest ? guest : host;
    console.log(`  (${loserIsGuest ? 'Guesty' : 'Hosty'} busted)`);

    // ── Nothing happens by itself, and the busted player cannot reload ──
    await sleep(4000);
    check((await restock.count()) > 0, 'four seconds later they are still busted: no automatic reload');
    check((await loser.getByRole('button', { name: /rebuy|reload|buy back/i }).count()) === 0, 'the busted player has no rebuy button');
    if (loserIsGuest) {
      check((await guest.getByRole('button', { name: /^Restock/ }).count()) === 0, 'a player who is not the host sees no Restock button');
      const told = await guest.getByText(/host can restock you/i).first().isVisible().catch(() => false);
      check(told, 'the busted player is told the host can restock them');
      if (SHOTS) await guest.screenshot({ path: `${SHOTS}/restock-busted-player.png` });
    }

    // ── Host restocks; play resumes ──
    await restock.first().click();
    const gone = await waitFor(async () => (await restock.count()) === 0, 5000);
    check(gone, 'clicking Restock gives them chips again');
    const resumed = await waitFor(async () => {
      await shove(host);
      await shove(guest);
      return (await host.getByRole('button', { name: /^(Fold|Check|Call|All-in)/ }).count()) + (await guest.getByRole('button', { name: /^(Fold|Check|Call|All-in)/ }).count()) > 0;
    }, 20_000);
    check(resumed, 'and the next hand is dealt with both players in');
  } catch (error) {
    check(false, `test aborted: ${error.message.split('\n')[0]}`);
    if (SHOTS) for (const [i, page] of pages.entries()) await page.screenshot({ path: `${SHOTS}/host-tools-fail-${i}.png` }).catch(() => {});
  } finally {
    await browser.close();
  }

  console.log(problems.length === 0 ? '\n✓ host tools test passed' : `\n${problems.length} problem(s)`);
  process.exit(problems.length === 0 ? 0 : 1);
}

main();
