import { expect, test, type Page } from '@playwright/test';

import { TOWN_MATCH_TOPIC_ID } from '../../../packages/shared-test/wire-meter/wire-budgets.ts';
import { startTownMatch } from '../grumpy-town/match-browser.ts';
import { TOWN_API, TOWN_PAGE_ORIGIN } from './wire-meter-services.ts';
import { WireMeter } from './wire-meter.ts';

const WINDOW_MS = 20_000;
/** Turning this often keeps a player off the walls: one that walks on stands at a wall after 2 to 7 s. */
const TURN_MS = 2_000;
/** Players who turned covered 29 or more between the turns. One that walked on into the nearest wall covered 5. */
const MINIMUM_WALKED_DISTANCE = 15;

/** What a page showed at the turns of its player. */
interface Walk {
    readonly distance: number;
    /** The carriers of the last live frame: poses from the host, controls from the guest. */
    readonly liveCarriers: readonly string[];
}

test.use({ baseURL: TOWN_PAGE_ORIGIN, viewport: { width: 390, height: 844 }, hasTouch: true });

test('a Grumpy Town round of two, standing still and then moving', async ({ browser }) => {
    const meter = await WireMeter.open(TOWN_API);
    try {
        const host = await (await meter.openMemberContext(browser, 'host')).newPage();
        const guest = await (await meter.openMemberContext(browser, 'guest')).newPage();
        await startTownMatch([host, guest]);
        // Without a GPU the game sends more or fewer match frames from run to run, so they pace the window.
        await meter.writeWindow({ workload: 'town-still', windowMs: WINDOW_MS, pacingTopicId: TOWN_MATCH_TOPIC_ID });

        const windowEnd = new AbortController();
        const [, ...walks] = await Promise.all([
            meter.writeWindow({ workload: 'town-moving', windowMs: WINDOW_MS, pacingTopicId: TOWN_MATCH_TOPIC_ID })
                .finally(() => windowEnd.abort()),
            walkBackAndForth(host, windowEnd.signal),
            walkBackAndForth(guest, windowEnd.signal)
        ]);
        for (const { distance, liveCarriers } of walks) {
            expect(distance, 'the player walked through the window').toBeGreaterThan(MINIMUM_WALKED_DISTANCE);
            // Over the WebSocket the small live frames count as match frames and lower the bytes per frame.
            expect(new Set(liveCarriers), 'live frames went over RTC').toEqual(new Set(['rtc']));
        }
        for (const page of [host, guest]) {
            await expect(page.locator('#online-game')).toHaveAttribute('data-phase', 'playing');
        }
    }
    finally {
        await meter.close();
    }
});

async function walkBackAndForth(page: Page, stop: AbortSignal): Promise<Walk> {
    const game = page.locator('#online-game');
    const readX = async () => Number(await game.getAttribute('data-x'));
    const liveCarriers: string[] = [];
    let distance = 0;
    let lastX = await readX();
    while (!stop.aborted) {
        for (const key of ['KeyD', 'KeyA']) {
            await page.keyboard.press(key, { delay: TURN_MS });
            const x = await readX();
            distance += Math.abs(x - lastX);
            lastX = x;
            liveCarriers.push(await game.getAttribute('data-live-send') ?? 'none');
        }
    }
    return { distance, liveCarriers };
}
