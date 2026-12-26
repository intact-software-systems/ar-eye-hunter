import { expect, test } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture, worldFile } from './studio-controls.ts';

test('make a stage beside a friend without replacing the drawing on paper', async ({ page, context }) => {
    await meet(page);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    const before = (await worldFile(page)).world;
    await page.keyboard.press('Escape');
    for (const step of ['Enter world', 'My companion', 'Draw here', 'Cancel', 'My companion', 'Draw here']) {
        await button(page, step).click({ timeout: 4000 });
    }
    const paper = page.getByLabel('New drawing blocks');
    await paper.click();
    await button(page, 'Guide').click();
    await expect(button(page, 'Guide')).toHaveAttribute('aria-pressed', 'false');
    await picture(page, 'stage');
    await button(page, 'Preview here').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    expect(world.sketch).toEqual(before.sketch);
    expect(world.objects[1].sketch.grid.filter(Boolean).length).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.objects).toEqual(before.objects);
});

test('a maker can keep an idea on the map and return to it without hints', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Enter world', 'Quick build', 'Ideas here', 'Save this spot']) {
        await button(page, name).click({ timeout: 3500 });
    }
    await page.getByLabel('Pin name').fill('My pier');
    await button(page, 'Save pin').click();
    await button(page, 'Back').click();
    await button(page, 'Back').click();
    await button(page, 'Quick build').click();
    await button(page, 'Ideas here').click();
    await button(page, '★ My pier').click();
    await expect(page.getByText(/My pier ·/)).toBeVisible();
});

test('only a confirmed drawing gets a first hop on return', async ({ page }) => {
    await meet(page);
    await button(page, 'Close').click();
    for (const action of ['Cancel', 'Place']) {
        for (const label of ['My companion', 'Draw here']) {
            await button(page, label).click();
        }
        await page.getByLabel('New drawing blocks').click();
        await button(page, 'Preview here').click();
        if (action === 'Place') {
            // The camera can put the preview on the companion or on open ground.
            await button(page, 'Land').click();
            await expect(button(page, 'Place')).toBeEnabled();
        }
        for (const label of [action, 'Resume play']) {
            await button(page, label).click({ timeout: 5000 });
        }
        if (action === 'Cancel') {
            await expect(button(page, 'Make it hop')).toHaveCount(0);
        }
    }
    await button(page, 'Make it hop').click({ timeout: 4500 });
    await expect(page.getByText('Hop! 1')).toBeVisible();
    await button(page, 'Dismiss hop').click();
});

for (const [width, height] of [[320, 568], [568, 320]]) {
    test('draw ahead and return with the keyboard at ' + width + ' × ' + height, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/#studio');
        for (const label of ['Enter world', 'Quick build', 'Ideas here', 'Draw here']) {
            await button(page, label).click({ timeout: 9000 });
        }
        const sheet = page.getByRole('dialog', { name: 'Draw together' });
        await expect(sheet).toBeVisible();
        await page.getByLabel('New drawing blocks').click();
        for (const name of ['Guide', 'Preview here', 'Cancel']) {
            const target = button(page, name);
            await target.scrollIntoViewIfNeeded();
            const box = await target.boundingBox();
            expect(box?.height).toBeGreaterThanOrEqual(44);
            expect(box?.width).toBeGreaterThanOrEqual(44);
            await target.click({ trial: true, timeout: 4000 });
        }
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await button(page, 'Quick build').click();
        await expect(button(page, 'Ideas here')).toBeVisible();
    });
}
