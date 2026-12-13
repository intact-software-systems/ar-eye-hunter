import { expect, test } from '@playwright/test';
import sharp from 'sharp';

const studio = 'http://127.0.0.1:5718/';

test('search finds layouts and opens the selected game and action from rest', async ({ page }) => {
    await page.goto(studio);
    const search = page.getByRole('searchbox', { name: 'Search collection' });
    await search.fill('unlisted');
    await expect(page.getByText('No matches')).toBeVisible();
    await search.fill('VAULT-bay');
    await page.getByRole('button', { name: /Vault bay/ }).click();
    await expect(page.getByRole('heading', { name: 'Vault bay' })).toBeVisible();
    await search.fill('ar-eye-hunter-v1 signal pillar');
    await page.getByRole('button', { name: /Signal pillar/ }).click();
    await expect(page.getByLabel('Selection')).toHaveValue('ar-eye-hunter-v1');
    await search.fill('relic walk explorer');
    const walk = page.getByRole('button', { name: /Walk/ });
    await walk.press('Enter');
    await expect(page.getByLabel('Selection')).toHaveValue('relic-hunters-v1');
    await expect(page.getByLabel('Animation')).toHaveValue('Walk');
    await page.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByLabel('Clip time')).not.toHaveValue('0');
    await walk.click();
    await expect(page.getByRole('button', { name: 'Play' })).toBeEnabled();
    await expect(page.getByLabel('Clip time')).toHaveValue('0');
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toBeFocused();
    await expect(page.getByRole('button', { name: /Atlas beacon/ })).toBeVisible();
});

test('a downloaded PNG compares with the same and changed frame after restart', async ({ page }, info) => {
    await page.goto(studio);
    const save = page.getByRole('button', { name: 'Save PNG' });
    const pending = page.waitForEvent('download');
    await save.click();
    const path = info.outputPath('reference.png');
    await (await pending).saveAs(path);
    const pixels = await sharp(path).stats();
    expect(pixels.channels[3].max).toBe(255);
    await page.reload();
    const compare = page.getByLabel('Compare PNG');
    const dialog = page.getByRole('dialog');
    await expect(compare).toBeEnabled();
    await compare.setInputFiles(path);
    await expect(dialog.getByText('0 pixels changed', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to live view' }).click();
    await page.getByLabel('Wireframe').check();
    await compare.setInputFiles(path);
    await expect(dialog).toContainText(/[1-9][\d,]* pixels changed/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.setViewportSize({ width: 390, height: 760 });
    await compare.setInputFiles(path);
    await expect(page.getByText(/size mismatch/i)).toBeVisible();
    await compare.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
    await expect(page.getByText(/cannot read/i)).toBeVisible();
    expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
});
