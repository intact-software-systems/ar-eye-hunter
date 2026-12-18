import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('polish on a small phone, compare the original and place a smooth copy offline', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const name of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, name).click();
    }
    const paper = (await worldFile(page)).world.sketch;
    await page.keyboard.press('Escape');
    for (const [width, height] of [[320, 568], [480, 320]]) {
        await page.setViewportSize({ width, height });
        for (const name of ['Polish 3D', 'Show original', 'Show polished', 'Cancel preview']) {
            const control = button(page, name);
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
    for (const name of ['Polish 3D', 'Use shape', 'Undo', 'Polish 3D', 'Use shape', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    expect(world.objects[0].surface).toBe('Smooth');
    expect(world.objects[0].sketch.grid).toEqual(paper.grid);
});
