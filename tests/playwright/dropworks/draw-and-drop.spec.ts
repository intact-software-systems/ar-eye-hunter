import { expect, test } from '@playwright/test';

import { drawBoardPath, readBoundingBox } from './board-browser.ts';

/** Chromium's touch-sourced click, whose source capabilities the DOM library does not declare. */
interface TouchSourcedClick extends PointerEvent {
    readonly sourceCapabilities?: { readonly firesTouchEvents: boolean; } | null;
}

test('a hand-drawn weight opens the bridge and can be edited and mixed with another brush', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    const offer = page.getByRole('button', { name: 'Save as an app' });
    await page.getByRole('button', { name: 'Need a hint?' }).click();
    await expect(page.locator('#hint-text')).toBeVisible();
    const board = await readBoundingBox(page.locator('#drawing'));
    await drawBoardPath(page, [[2.6, 5.4], [3.3, 5.8], [3.4, 5.35], [2.7, 5.35]], 5);
    await expect(page.getByText('1 shape', { exact: true })).toBeVisible();
    await expect(offer).toBeHidden();
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.getByText('The tug made it to the buoy!')).toBeVisible({ timeout: 28000 });
    await expect(offer).toBeVisible();
    await page.getByRole('button', { name: 'Edit & retry' }).click();
    await expect(offer).toBeHidden();
    await page.getByLabel('Scenery').selectOption('blueprint');
    await page.getByRole('button', { name: 'Pencil' }).click();
    await page.mouse.click(board.x + board.width / 2, board.y + board.height / 3);
    await expect(page.getByText('2 shapes', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('1 shape', { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
});

test('a touch player can draw, drop, change scenery and retry on a small screen', async ({ browser, baseURL }) => {
    const page = await browser.newPage({
        baseURL,
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        ignoreHTTPSErrors: process.env.DROPWORKS_TEST_SELF_SIGNED === '1'
    });
    await page.goto('/');
    await page.getByLabel('Scenery').selectOption('print');
    await page.getByRole('button', { name: 'Chalk' }).tap();
    const board = await readBoundingBox(page.locator('#drawing'));
    const touch = await page.context().newCDPSession(page);
    const x = board.x + board.width * 0.22;
    const y = board.y + board.height * 0.32;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 34, y: y + 8 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByText('1 shape', { exact: true })).toBeVisible();
    const drop = page.getByRole('button', { name: 'Drop shapes' });
    const dropBox = await readBoundingBox(drop);
    const dropX = dropBox.x + dropBox.width / 3;
    const dropY = dropBox.y + dropBox.height / 2;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: dropX, y: dropY }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: dropX + 50, y: dropY }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByText('Drawing', { exact: true })).toBeVisible();

    const blockedClick = await drop.evaluateHandle((button: HTMLButtonElement) => {
        // Chromium can deliver the complete touch sequence without a click afterward.
        const controller = new AbortController();
        button.addEventListener('click', (event: TouchSourcedClick) => {
            if (event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents) {
                event.stopImmediatePropagation();
            }
        }, { capture: true, signal: controller.signal });
        return controller;
    });
    await drop.tap();
    await blockedClick.evaluate((controller) => controller.abort());
    await blockedClick.dispose();
    await expect(page.getByText('Under way', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit & retry' }).tap();
    await expect(page.getByText('Drawing', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Drop shapes' }).press('Enter');
    await expect(page.getByText('Under way', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit & retry' }).press('Space');
    await expect(page.getByText('1 shape', { exact: true })).toBeVisible();
    await page.close();
});
