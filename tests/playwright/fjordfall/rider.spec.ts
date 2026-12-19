import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';
test('choose the seat and grip before boarding', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring to life', 'Drive']) {
        await button(page, action).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Bring to life' });
    await dialog.getByText('Rider', { exact: true }).click();
    await dialog.getByLabel('Seat').selectOption('Left');
    await dialog.getByLabel('Grip height').selectOption('Low');
    for (
        const action of [
            'Wings and wheels',
            'Choose world',
            'Fjordfall · 0 objects',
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
