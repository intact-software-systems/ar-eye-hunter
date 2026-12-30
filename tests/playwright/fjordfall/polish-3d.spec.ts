import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('polish on a small phone, compare the original and place a smooth copy offline', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const paper = (await worldFile(page)).world.sketch;
    await page.keyboard.press('Escape');
    await button(page, 'Shape').click();
    for (const [width, height] of [[320, 568], [480, 320]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Edit details', 'Clay or plush', 'Show original', 'Show polished', 'Cancel preview']) {
            const control = button(page, name);
            if (name === 'Clay or plush') {
                await control.scrollIntoViewIfNeeded();
            }
            await expect(control).toBeInViewport({ ratio: 1 });
            await control.click();
            if (name === 'Show original') {
                await expect(button(page, 'Use shape')).toBeDisabled();
            }
            if (name === 'Show polished') {
                await expect(button(page, 'Use shape')).toBeEnabled();
            }
        }
    }
    for (
        const name of [
            'Edit details',
            'Clay or plush',
            'Use shape',
            'Undo',
            'Edit details',
            'Clay or plush',
            'Use shape',
            'Place in world',
            'Place'
        ]
    ) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    expect(world.objects[0].surface).toBe('Smooth');
    expect(world.objects[0].sketch.grid).toEqual(paper.grid);
});

test('choose a toy from the drawing and compare a one-sided painting without losing the finish', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const step of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Shape', 'Edit details', 'Clay or plush']) {
        await button(page, step).click();
    }
    for (const option of ['Clay', 'Plush', 'Blocky']) {
        const card = button(page, option);
        await expect(card.getByRole('img')).toBeInViewport({ ratio: 1, timeout: 2000 });
        await card.click();
        await expect(card).toHaveAttribute('aria-pressed', 'true');
    }
    await button(page, 'Plush').click();
    await button(page, 'Front only').click();
    await button(page, 'Show original').click();
    await button(page, 'Show polished').click();
    await expect(button(page, 'Front only')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Use shape').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(Object.values(world.objects[0].paintProperties ?? {}).some((value) => value?.style === 'Plush')).toBe(true);
});
