import { test } from '@playwright/test';

import { startTownMatch } from '../grumpy-town/match-browser.ts';
import { TOWN_API, TOWN_PAGE_ORIGIN } from './wire-meter-services.ts';
import { WireMeter } from './wire-meter.ts';

const WINDOW_MS = 20_000;
/** Without a GPU the game sends more or fewer match frames from run to run. */
const PACING_TOPIC_ID = 'app.grumpy-town.match';

test.use({ baseURL: TOWN_PAGE_ORIGIN, viewport: { width: 390, height: 844 }, hasTouch: true });

test('a Grumpy Town round of two, standing still and then moving', async ({ browser }) => {
    const meter = await WireMeter.open(TOWN_API);
    try {
        const host = await (await meter.openMemberContext(browser, 'host')).newPage();
        const guest = await (await meter.openMemberContext(browser, 'guest')).newPage();
        await startTownMatch([host, guest]);
        await meter.writeWindow({ workload: 'town-still', windowMs: WINDOW_MS, pacingTopicId: PACING_TOPIC_ID });
        await Promise.all([host.keyboard.down('KeyD'), guest.keyboard.down('KeyA')]);
        await meter.writeWindow({ workload: 'town-moving', windowMs: WINDOW_MS, pacingTopicId: PACING_TOPIC_ID });
    }
    finally {
        await meter.close();
    }
});
