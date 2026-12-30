import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';
test('choose the seat and grip before boarding', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Play in world', 'Drive']) {
        await button(page, action).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Play in world' });
    await dialog.getByText('Rider', { exact: true }).click();
    await dialog.getByLabel('Seat').selectOption('Left');
    await dialog.getByLabel('Grip height').selectOption('Low');
    for (
        const action of [
            'Wings and wheels',
            'Copy here',
            'Start driving',
            'Take flight',
            'Land',
            'Exit Creation 1',
            'Edit world'
        ]
    ) {
        await button(page, action).click();
    }
    expect((await worldFile(page)).world.objects[0].pilotFit).toEqual({ side: 'Left', grip: 'Low' });
});
