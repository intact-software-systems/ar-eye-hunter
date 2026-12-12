import { expect, test } from '@playwright/test';

test('inspect the game rig on steps, change quality mid-gesture and switch game builds', async ({ page }) => {
    await page.goto('http://127.0.0.1:5718/');
    await page.getByRole('link', { name: 'Pose viewer' }).click();
    const status = page.locator('#status');
    await expect(status).toHaveText(/AR Eye Hunter · LOD/);
    await page.getByRole('button', { name: 'Pause' }).click();
    const left = page.getByRole('slider', { name: 'Left foot' });
    await expect(left).toHaveValue('8');
    await page.getByRole('button', { name: 'Level ground' }).click();
    await expect(left).toHaveValue('0');
    await left.press('ArrowRight');
    await expect(left).toHaveValue('1');
    await page.getByLabel('Gait').selectOption({ label: 'Walk' });
    await page.getByRole('button', { name: 'Interact' }).click();
    await page.getByLabel('Quality').selectOption('low');
    await expect(status).toHaveText('AR Eye Hunter · LOD 3');
    await expect(page.locator('#body')).toHaveText('Walk');
    await expect(page.locator('#count')).toHaveText('1');
    await page.getByLabel('Selection').selectOption({ label: 'Relic Hunters' });
    await expect(status).toHaveText('Relic Hunters · LOD 3');
    await expect(page.locator('#count')).toHaveText('0');
    await page.getByRole('link', { name: 'Asset studio' }).click();
    await expect(page.getByLabel('Three.js model')).toBeVisible();
});
