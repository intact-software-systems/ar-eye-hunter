import { test } from '@playwright/test';

import { startTownMatch } from '../grumpy-town/match-browser.ts';
import { TOWN_API, TOWN_PAGE_ORIGIN } from './wire-meter-services.ts';
import { WireMeter } from './wire-meter.ts';

const WINDOW_MS = 20_000;

test.use({ baseURL: TOWN_PAGE_ORIGIN, viewport: { width: 390, height: 844 }, hasTouch: true });

test('a Grumpy Town round of two, standing still and then moving', async ({ browser }) => {
    const meter = await WireMeter.open(TOWN_API);
    try {
        const host = await (await meter.openMemberContext(browser, 'host')).newPage();
        const guest = await (await meter.openMemberContext(browser, 'guest')).newPage();
        await startTownMatch([host, guest]);
        await meter.writeWindow('town-still', WINDOW_MS);
        await Promise.all([host.keyboard.down('KeyD'), guest.keyboard.down('KeyA')]);
        await meter.writeWindow('town-moving', WINDOW_MS);
    }
    finally {
        await meter.close();
    }
});
