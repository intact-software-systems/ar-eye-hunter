import { expect, test } from '@playwright/test';

import {
    agreeToViewing,
    expectViewingEnded,
    openViewer,
    stopViewing
} from '../../../tests/playwright/public-viewing.ts';
import { moveChecker, openCheckers, seatBoth } from './evening.ts';

const phone = { viewport: { width: 375, height: 700 } };
test.use(phone);

test('somebody without an account sees the board of Checkers when both agreed, until one of them stops it', async ({ browser, page }) => {
    const guest = await seatBoth(page, await browser.newPage(phone));
    const { red, ivory } = await openCheckers(page, guest);
    const viewer = await openViewer(browser, await agreeToViewing([red, ivory]), phone);
    try {
        await expect(viewer.page.getByText('Red to move')).toBeVisible();
        await moveChecker(red, 'c3', 'd4');
        await expect(viewer.page.getByRole('button', { name: /^d4 red/ })).toBeVisible();
        await expect(viewer.page.getByText('Ivory to move')).toBeVisible();
        await expect(viewer.page.locator('body')).not.toContainText(/Alex|Bea/);

        await stopViewing(ivory);
        await expectViewingEnded(viewer.page);
        await expect(red.getByText('Let people watch · 1 of 2 agreed')).toBeVisible();
        expect(viewer.apiRequests).toEqual([]);
    }
    finally {
        await Promise.all([viewer.page, guest].map((opened) => opened.close()));
    }
});
