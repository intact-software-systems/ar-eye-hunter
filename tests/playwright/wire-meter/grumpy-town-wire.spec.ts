import { expect, test, type Page } from '@playwright/test';

import { TOWN_MATCH_TOPIC_ID, TOWN_WORKLOAD } from '../../../packages/shared-test/wire-meter/wire-budgets.ts';
import { decodeMatchWire, startTownMatch } from '../grumpy-town/match-browser.ts';
import { computeWalkedShare, type WalkLeg } from './compute-walked-share.ts';
import { PlainMeteredConnections } from './metered-connections.ts';
import { readBudgetWorkload, TOWN_API, TOWN_PAGE_ORIGIN } from './wire-meter-services.ts';
import { WireMeter } from './wire-meter.ts';

const WINDOW_MS = 20_000;
/** Turning this often keeps a player off the walls. */
const TURN_MS = 2_000;
/** Six recorded walks gave 0.8 to 1: a player is held up for a leg or two in some. Two walks with one dead key gave 0.4. */
const MINIMUM_WALKED_SHARE = 0.6;
/**
 * Live frames count as match frames but are small, about 300 B, so each one lowers the bytes per frame by about 1.6.
 * Four stay within 1%. Six recorded windows had none, and a round without RTC gets about 150.
 */
const MAXIMUM_LIVE_FRAMES = 4;

test.use({ baseURL: TOWN_PAGE_ORIGIN, viewport: { width: 390, height: 844 }, hasTouch: true });

test('a Grumpy Town round of two, standing still and then moving', async ({ browser }) => {
    const meter = await WireMeter.open(TOWN_API, await PlainMeteredConnections.open(browser, TOWN_API));
    try {
        const host = await (await meter.openMemberContext('host')).newPage();
        const guest = await (await meter.openMemberContext('guest')).newPage();
        const liveFrameTimesMs = recordLiveFramesOverWebSocket(guest);
        await startTownMatch([host, guest]);
        // Without a GPU the game sends more or fewer match frames from run to run, so they pace the window.
        if (readBudgetWorkload() === undefined) {
            await meter.writeWindow({
                workload: 'town-still',
                windowMs: WINDOW_MS,
                pacingTopicId: TOWN_MATCH_TOPIC_ID
            });
        }

        const windowEnd = new AbortController();
        const [window, ...walks] = await Promise.all([
            meter.writeWindow({ workload: TOWN_WORKLOAD, windowMs: WINDOW_MS, pacingTopicId: TOWN_MATCH_TOPIC_ID })
                .finally(() => windowEnd.abort()),
            walkBackAndForth(host, windowEnd.signal),
            walkBackAndForth(guest, windowEnd.signal)
        ]);
        for (const legs of walks) {
            expect(computeWalkedShare(legs, window), 'the players walked through the window')
                .toBeGreaterThan(MINIMUM_WALKED_SHARE);
        }
        expect(
            liveFrameTimesMs.filter((atMs) => atMs >= window.fromMs && atMs < window.toMs).length,
            'the live frames went over RTC'
        ).toBeLessThanOrEqual(MAXIMUM_LIVE_FRAMES);
        for (const page of [host, guest]) {
            await expect(page.locator('#online-game')).toHaveAttribute('data-phase', 'playing');
        }
    }
    finally {
        await meter.close();
    }
});

/** When the page received a live frame over its WebSocket, from before it opens. */
function recordLiveFramesOverWebSocket(page: Page): readonly number[] {
    const timesMs: number[] = [];
    page.on('websocket', (socket) =>
        socket.on('framereceived', ({ payload }) => {
            const kind = decodeMatchWire(payload)?.action.kind;
            if (kind === 'poses' || kind === 'controls') {
                timesMs.push(Date.now());
            }
        }));
    return timesMs;
}

async function walkBackAndForth(page: Page, stop: AbortSignal): Promise<readonly WalkLeg[]> {
    const game = page.locator('#online-game');
    const readX = async () => Number(await game.getAttribute('data-x'));
    const legs: WalkLeg[] = [];
    let x = await readX();
    while (!stop.aborted) {
        const key = legs.length % 2 === 0 ? 'KeyD' : 'KeyA';
        const fromMs = Date.now();
        await page.keyboard.press(key, { delay: TURN_MS });
        const nextX = await readX();
        legs.push({ fromMs, toMs: Date.now(), distanceAlongKey: key === 'KeyD' ? nextX - x : x - nextX });
        x = nextX;
    }
    return legs;
}
