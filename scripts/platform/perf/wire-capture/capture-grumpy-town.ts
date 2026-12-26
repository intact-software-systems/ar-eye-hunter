import { test } from '@playwright/test';

import { startTownMatch } from '../../../../tests/playwright/grumpy-town/match-browser.ts';
import { WireRecorder, writeWireCapture } from './wire-recorder.ts';

test.use({ baseURL: 'http://127.0.0.1:5182', viewport: { width: 390, height: 844 }, hasTouch: true });

for (const repeat of [1, 2, 3]) {
    test(`grumpy-town round ${repeat}`, async ({ browser }) => {
        const host = await browser.newPage();
        const guest = await browser.newPage();
        const recorders = [new WireRecorder(host, 'host'), new WireRecorder(guest, 'guest-1')];
        await startTownMatch([host, guest]);
        await writeWireCapture({ scenario: 'grumpy-town-still-2', repeat, windowMs: 20_000, recorders });
        await Promise.all([host.keyboard.down('KeyD'), guest.keyboard.down('KeyA')]);
        await writeWireCapture({ scenario: 'grumpy-town-moving-2', repeat, windowMs: 20_000, recorders });
    });
}
