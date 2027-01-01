import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, drawSquare } from './studio-controls.ts';

test.use({ hasTouch: true, viewport: { width: 1366, height: 768 } });

async function openFront(page: Page) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await drawSquare(page);
    for (const name of ['Make 3D', 'Sculpt', 'View', 'Front', 'Sculpt']) {
        await button(page, name).click();
    }
    const canvas = page.getByLabel('Creation workshop', { exact: true });
    const box = (await canvas.boundingBox())!;
    const y = Math.round(box.y + box.height / 2);
    const patch = page.getByText('Drag up or down', { exact: true });

    // Probe the rendered edge with precise mouse clicks so the test follows camera fitting.
    let inside = Math.round(box.x + box.width / 2);
    let outside = Math.floor(box.x + box.width - 2);
    await page.mouse.click(inside, y);
    await expect(patch).toBeVisible();
    while (outside - inside > 1) {
        const x = Math.floor((inside + outside) / 2);
        await page.mouse.click(x, y);
        if (await patch.isVisible()) {
            inside = x;
        }
        else {
            outside = x;
        }
    }
    const x = outside + 4;
    await page.mouse.click(x, y);
    await expect(patch).toBeHidden();
    return { x, y };
}

test('touch Sculpt grabs just outside paint and holds a step through jitter @chromium-touch', async ({ page }) => {
    const { x, y } = await openFront(page);
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 16 }] });
    await expect(page.getByText('Pull 1', { exact: true })).toBeVisible({ timeout: 2000 });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 7 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
    const undo = button(page, 'Undo');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(undo).toBeDisabled();
});

test('touch Pull extends an edge from a near miss in a single edit @chromium-touch', async ({ page }) => {
    const { x, y } = await openFront(page);
    for (const name of ['Done', 'Pencil', 'Pull']) {
        await button(page, name).click();
    }
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 52, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
    const undo = button(page, 'Undo');
    await expect(undo).toBeEnabled({ timeout: 2000 });
    await undo.click();
    await expect(undo).toBeDisabled();
});

test('touch Pull ignores six pixels of tap drift on a small canvas @chromium-touch', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Draw mine', 'More tools', 'Fill']) {
        await button(page, name).click();
    }
    await page.getByLabel('Drawing canvas').click();
    for (const name of ['Make 3D', 'Pencil', 'Pull']) {
        await button(page, name).click();
    }
    await page.setViewportSize({ width: 480, height: 320 });
    const box = (await page.getByLabel('Creation workshop', { exact: true }).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 6, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.detach();
    await expect(button(page, 'Undo')).toBeDisabled({ timeout: 2000 });
});
