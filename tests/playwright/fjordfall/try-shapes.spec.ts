import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('compare body profiles on a phone and keep the source offline', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    for (const label of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, label).click();
    }
    const initial = (await worldFile(page)).world.sketch;
    await page.keyboard.press('Escape');
    for (
        const label of ['Try shapes', 'Round', 'My original', 'Tapered']
    ) {
        const control = button(page, label);
        await expect(control).toBeInViewport({ ratio: 1, timeout: 3500 });
        await control.click();
    }
    await button(page, 'Use shape').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch).toEqual(initial);
});
