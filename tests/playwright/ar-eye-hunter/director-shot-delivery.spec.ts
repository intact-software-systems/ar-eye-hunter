import { expect, type Locator, type Page } from '@playwright/test';

import { installLiveRtcFault } from '../dropworks/live-rtc-trial.ts';
import { COMPACT_GAME_WINDOW, setGameWindow } from '../game-window.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { DirectorShotArrivals, type DirectorShotArrival } from './director-shot-arrivals.ts';
import { enterDirectedArena } from './enter-directed-arena.ts';
import { getArenaDiagnosticsValue } from './get-arena-diagnostics-value.ts';
import { keepPointerFree } from './keep-pointer-free.ts';

/**
 * How long a shot the test gave up on may still reach the guest's count: a shot lives 5 s, and the page needs a moment
 * to show it. A retry waits that long, so the count it starts from is settled.
 */
const SHOT_SETTLED_MS = 6_000;

/** The life the late shot must have left when it is handed over: time for one more shot to be fired and shown. */
const LATE_SHOT_MARGIN_MS = 1_000;

/** How often a round looks for a shot: the late one lives 5 s, so slow looking would use up its life. */
const SHOWN_SHOT_POLL_MS = 100;

/** How long the guest's page may take to draw a count it already holds. */
const COUNT_DRAWN_MS = 1_000;

/** One player's shots, and where the other player's page counts the ones it is shown. */
interface ShotExchange {
    readonly director: Page;
    readonly arrivals: DirectorShotArrivals;
    readonly shownShots: Locator;
}

roomBrowserTest(
    'a guest is shown the director\'s shots over RTC and then the WebSocket, but not one that a newer shot overtook',
    async ({ page: alice, guest: bob }) => {
        // Longer than the limits of the arena's entry and of every phase together, so a slow run ends on a named one.
        roomBrowserTest.setTimeout(480_000);
        roomBrowserTest.skip(process.env.RALLAR_ARENA_FULL_STACK !== '1', 'Requires the local API-v1 memory fixture.');
        await alice.addInitScript(installLiveRtcFault, false);
        const arrivals = await DirectorShotArrivals.observe(bob);
        await enterDirectedArena(alice, bob);
        await keepPointerFree(alice);
        await bob.getByRole('button', { name: 'Diag', exact: true }).click();
        // The software renderer draws a full-size arena too slowly for a shot that lives 5 s, or for the page's clock.
        await setGameWindow([alice, bob], COMPACT_GAME_WINDOW);
        // The guest drops a director's output until it has accepted that director.
        await expect(getArenaDiagnosticsValue(bob, 'Fresh')).toHaveText('yes');
        const shownShots = getArenaDiagnosticsValue(bob, 'Shots');
        const exchange: ShotExchange = { director: alice, arrivals, shownShots };

        await fireUntilShownOver(exchange, 'rtc');
        const shown = await handOverShotBetweenNewerOnes(exchange);
        await expect(shownShots, 'the guest is not shown the shot a newer one overtook').toHaveText(String(shown));

        await alice.evaluate(() => window.__dropworksLiveRtcFault.block());
        await fireUntilShownOver(exchange, 'ws');
        await fireUntilShownOver(exchange, 'ws');

        const stamps = (await arrivals.read()).toSorted((left, right) => left.shotSeq - right.shotSeq)
            .map(({ edgeOrder }) => edgeOrder);
        expect([...new Set(stamps.map((stamp) => stamp?.stream))], 'the shots of both carriers state one stream')
            .toEqual([expect.any(String)]);
        const positions = stamps.map((stamp) => stamp?.position ?? Number.NaN);
        expect(positions, 'the shots state rising positions in the order they were fired')
            .toEqual([...new Set(positions)].toSorted((left, right) => left - right));
    }
);

/**
 * Fires until one shot reaches the guest over `carrier` and is shown. A shot is sent once and lives 5 s, so a stalled
 * page may rightly drop one; the next is fired once that one can no longer count.
 */
async function fireUntilShownOver(exchange: ShotExchange, carrier: DirectorShotArrival['carrier']): Promise<void> {
    const { director, arrivals, shownShots } = exchange;
    await expect(async () => {
        const shown = Number(await shownShots.innerText());
        const earlier = (await arrivals.read()).length;
        await fireShots(director, 1);
        await expect.poll(async () => (await arrivals.read()).slice(earlier).map((arrival) => arrival.carrier), {
            message: `a director shot reaches the guest over ${carrier}`,
            timeout: SHOT_SETTLED_MS
        }).toEqual([carrier]);
        await expect(shownShots, `a director shot that came over ${carrier} is shown`)
            .toHaveText(String(shown + 1), { timeout: SHOT_SETTLED_MS });
    }).toPass({ timeout: 60_000, intervals: [SHOT_SETTLED_MS] });
}

/**
 * Fires two shots and hands the guest the first one late, once the second is shown; then fires a third, and waits until
 * the first can no longer be shown. Answers the guest's count with the second and the third in it. The late shot goes in
 * only once the newer one is shown because the guest admits each arrival on its own, so two handed over together could
 * change places. The third shows that the guest still took shots while the late one lived: a guest that stalled would
 * drop the late shot for its age, whatever its order. A round whose second or third shot was not shown in time, or
 * whose late one was near the end of its life, says nothing of order: a fresh round is fired.
 */
async function handOverShotBetweenNewerOnes(exchange: ShotExchange): Promise<number> {
    const { director, arrivals, shownShots } = exchange;
    let shown = 0;
    let lateShotEndsAtMs = 0;
    await expect(async () => {
        shown = Number(await shownShots.innerText()) + 1;
        await arrivals.withholdNextShot();
        await fireShots(director, 2);
        await expect.poll(() => arrivals.isShotWithheld(), { timeout: SHOT_SETTLED_MS }).toBe(true);
        await expect.poll(async () => Number(await shownShots.innerText()), {
            message: 'the newer shot is shown',
            timeout: SHOT_SETTLED_MS,
            intervals: [SHOWN_SHOT_POLL_MS]
        }).toBe(shown);
        const late = await arrivals.handOverWithheldShot();
        lateShotEndsAtMs = Date.now() + late.remainingMs;
        expect(late.remainingMs, 'the late shot is handed over well within its lifetime')
            .toBeGreaterThan(LATE_SHOT_MARGIN_MS);
        await fireShots(director, 1);
        // At least: a guest that wrongly shows the late shot too must fail the caller's count, not this round.
        await expect.poll(async () => Number(await shownShots.innerText()), {
            message: 'the guest is shown a third shot while the late one lives',
            timeout: Math.max(1, lateShotEndsAtMs - Date.now()),
            intervals: [SHOWN_SHOT_POLL_MS]
        }).toBeGreaterThan(shown);
    }).toPass({ timeout: 90_000, intervals: [SHOT_SETTLED_MS] });
    await director.waitForTimeout(Math.max(0, lateShotEndsAtMs - Date.now()) + COUNT_DRAWN_MS);
    return shown + 1;
}

/**
 * Presses the trigger in the page itself, for every shot in one call. Playwright's own click waits for drawn frames,
 * which on a software-rendered page took up to 9 s, longer than a shot lives. The pause outlasts the weapon's cooldown.
 */
async function fireShots(player: Page, count: number): Promise<void> {
    await player.evaluate(async (shots) => {
        const canvas = document.querySelector('canvas.arena-canvas')!;
        for (let shot = 0; shot < shots; shot += 1) {
            for (const type of ['pointerdown', 'pointerup']) {
                canvas.dispatchEvent(new PointerEvent(type, { button: 0, pointerType: 'mouse', bubbles: true }));
            }
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }, count);
}
