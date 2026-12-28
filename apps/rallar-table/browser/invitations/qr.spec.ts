import { expect, test } from '@playwright/test';

import { checkersTitle, createInvitation, readInvitationQr } from '../players.ts';

test('mobile host can hide the join code, enlarge the QR and share a fresh table', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { link } = await createInvitation(page, checkersTitle);
    await page.getByRole('button', { name: 'Hide code' }).click();
    await expect(page.getByLabel('Join code')).toBeHidden();

    const image = page.getByRole('img', { name: 'Table invitation QR code' });
    const width = await image.evaluate((element) => element.clientWidth);
    await page.getByRole('button', { name: 'Enlarge QR code' }).click();
    await expect.poll(() => image.evaluate((element) => element.clientWidth)).toBeGreaterThan(width);
    expect(await readInvitationQr(page) === link).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await page.setViewportSize({ width: 844, height: 390 });
    await image.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect(image).toBeInViewport({ ratio: 1, timeout: 2000 });
    expect(await readInvitationQr(page) === link).toBe(true);
    await page.getByRole('button', { name: 'Reduce QR code' }).click();

    await page.getByRole('button', { name: 'Game library' }).click();
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Friend' }).click();
    await page.getByRole('button', { name: 'Create table' }).click();
    expect(await readInvitationQr(page) === link).toBe(false);
    await expect(page.getByLabel('Join code')).toBeHidden();
});

test('manual sharing remains available after an invitation image error', async ({ page }) => {
    const { link, code } = await createInvitation(page, checkersTitle);
    await page.getByRole('button', { name: 'Hide code' }).click();
    await page.getByRole('img', { name: 'Table invitation QR code' }).dispatchEvent('error', { bubbles: false });
    await expect(page.getByRole('status')).toContainText('QR unavailable');
    expect(await page.getByLabel('Table link').inputValue() === link).toBe(true);
    await page.getByRole('button', { name: 'Reveal code' }).click();
    expect(await page.getByLabel('Join code').inputValue() === code).toBe(true);
    await expect(page.getByRole('button', { name: 'Ready' })).toBeEnabled();
});
