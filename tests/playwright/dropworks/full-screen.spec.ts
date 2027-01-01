import { expect, test } from '@playwright/test';

import { readBoundingBox } from './board-browser.ts';

for (const [width, height] of [[1366, 768], [1920, 1080], [3440, 1440], [5120, 1440]]) {
    test(`the complete board and controls fit a ${width}×${height} desktop`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/');
        await page.getByRole('button', { name: 'Chalk' }).waitFor();
        const canvas = page.locator('#drawing');
        const board = await readBoundingBox(canvas);
        expect(board.width / board.height).toBeCloseTo(16 / 9, 2);
        await expect(canvas).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('button', { name: 'Drop shapes' })).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#count')).toBeInViewport({ ratio: 1 });
        await canvas.click({ position: { x: board.width / 2, y: board.height / 2 } });
        await page.getByRole('button', { name: 'Drop shapes' }).click();
        await expect(page.locator('#phase')).toHaveText('Under way');
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });
}

test('a wide desktop board can fill the screen and return to the same drawing', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/');
    const canvas = page.locator('#drawing');
    await canvas.click({ position: { x: 300, y: 200 } });
    await page.getByRole('button', { name: 'Full screen', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeInViewport();
    await expect.poll(() =>
        canvas.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return Math.max(Math.abs(rect.width - innerWidth), Math.abs(rect.height - innerHeight));
        })
    ).toBeLessThan(2);
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('button', { name: 'Chalk' }).click();
    await page.getByRole('button', { name: 'Exit full screen' }).click();
    await expect(page.locator('#count')).toHaveText('1 shape');
    await expect(page.getByRole('button', { name: 'Chalk' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
});

test('a portrait touch player can solve the expanded drawbridge with native fullscreen unavailable', async ({ browser, baseURL }) => {
    const page = await browser.newPage({
        baseURL,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true
    });
    try {
        await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
        await page.goto('/');
        await page.getByRole('button', { name: 'Full screen', exact: true }).tap();
        const rect = await readBoundingBox(page.locator('#drawing'));
        expect(rect.width).toBeCloseTo(390, 0);
        expect(rect.height).toBeCloseTo(390 * 16 / 9, 0);
        const touch = await page.context().newCDPSession(page);
        // The portrait board is the landscape board turned a quarter: board x runs down the screen.
        for (const [index, [x, y]] of [[2.6, 5.4], [3.3, 5.8], [3.4, 5.35], [2.7, 5.35]].entries()) {
            await touch.send('Input.dispatchTouchEvent', {
                type: index === 0 ? 'touchStart' : 'touchMove',
                touchPoints: [{ x: rect.x + y * rect.width / 9, y: rect.y + x * rect.height / 16 }]
            });
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.setViewportSize({ width: 844, height: 390 });
        await page.getByRole('button', { name: 'Drop shapes' }).tap();
        await expect(page.locator('#outcome')).toHaveText('The tug made it to the buoy!', { timeout: 28000 });
        await page.getByRole('button', { name: 'Save as an app' }).tap();
        const dialog = page.getByRole('dialog', { name: 'Save Dropworks as an app' });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
    }
    finally {
        await page.close();
    }
});

test('a phone keeps the expanded board when rotation ends browser fullscreen', async ({ browser, baseURL }) => {
    const page = await browser.newPage({
        baseURL,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true
    });
    try {
        await page.goto('/');
        await page.locator('#drawing').tap({ position: { x: 80, y: 50 } });
        await page.getByRole('button', { name: 'Full screen', exact: true }).tap();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);

        // A mobile browser can release native fullscreen before the new viewport arrives.
        await page.evaluate(async () => {
            const changed = new Promise<Event>((resolve) =>
                document.addEventListener('fullscreenchange', resolve, { once: true })
            );
            await document.exitFullscreen();
            await changed;
        });
        await page.setViewportSize({ width: 844, height: 390 });
        const exit = page.getByRole('button', { name: 'Exit full screen' });
        await expect(exit).toBeInViewport();
        await expect(page.getByRole('button', { name: 'Drop shapes' })).toBeEnabled();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(exit).toBeInViewport();
        await exit.tap();
        await expect(page.locator('#count')).toHaveText('1 shape');
        await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
    }
    finally {
        await page.close();
    }
});
