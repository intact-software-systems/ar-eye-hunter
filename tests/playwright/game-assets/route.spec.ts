import { expect, test } from '@playwright/test';

test('cross the vault, release the first arena and return with a crowd', async ({ page }) => {
    await page.goto('http://127.0.0.1:5718/');
    await page.getByRole('link', { name: 'World route' }).click({ timeout: 5000 });
    await page.getByRole('button', { name: 'Pause' }).click();
    const time = page.getByLabel('Route time');
    await time.fill('0');
    const active = page.locator('#areas');
    await expect(active).toContainText('West');
    await expect(active).not.toContainText('East');
    await page.getByLabel('Actors').selectOption('50');
    await time.fill('6.5');
    await expect(active).toContainText('East');
    await expect(active).not.toContainText('West');
    await time.fill('0');
    await expect(active).toContainText('West');
    await expect(page.locator('#actors-visible')).toHaveText(/[1-9]\d* of 50/);
    await expect(page.locator('#pending')).toHaveText('0');
    await expect(page.locator('#status')).toHaveText('Ready');
});

test('the world clock continues across the camera loop and can seek back', async ({ page }) => {
    await page.goto('http://127.0.0.1:5718/route.html');
    const time = page.getByLabel('Route time');
    await time.fill('14.99');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.locator('#time')).toHaveText(/^Lap 2 · /, { timeout: 5000 });
    await time.fill('0');
    await expect(page.locator('#time')).toHaveText('Lap 1 · 0.00 s');
});
