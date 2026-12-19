import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('change the feel of a ride without changing driving physics', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Try the trout', 'Make 3D', 'Bring to life', 'Drive']) {
        await button(page, action).click();
    }
    await page.getByRole('dialog', { name: 'Bring to life' }).getByText('Physics', { exact: true }).click();
    const feel = page.getByLabel('Ride feel');
    await expect(feel).toHaveValue('Steady');
    await feel.selectOption('Heavy');
    await button(page, 'Keep for later').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Drive').click();
    await page.getByRole('dialog', { name: 'Bring to life' }).getByText('Physics', { exact: true }).click();
    await expect(feel).toHaveValue('Heavy');
    await feel.selectOption('Light');
    for (const action of ['Choose world', 'Fjordfall · 0 objects', 'Start driving']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9]* km\/h$/)).toBeVisible();
    await page.keyboard.up('w');
    await button(page, 'Edit world').click();
    const [copy] = (await worldFile(page)).world.objects;
    expect(copy.rideFeel).toBe('Light');
    expect(copy.physics).toBeUndefined();
});
