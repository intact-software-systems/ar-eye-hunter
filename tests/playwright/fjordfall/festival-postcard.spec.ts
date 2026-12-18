import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('take one saved creation to the stage, skip its greeting and keep a still', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Try the trout', 'Make 3D', 'Place in world', 'Place']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await page.getByLabel('Import library file').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await page.getByLabel('Library name', { exact: true }).fill('Silver trout');
    await button(page, 'Save creation').click();
    await expect(page.getByRole('article').filter({ hasText: 'Silver trout' })).toBeVisible();
    await page.goto('/');
    await page.reload();
    await button(page, 'Choose world').click();
    await button(page, 'Festival of Inventions').click();
    await button(page, 'Saved creations').click({ timeout: 2500 });
    await button(page, 'Silver trout').click();
    await button(page, 'Wake up').click();
    await button(page, 'Skip greeting').click();
    await button(page, 'Save to album').click();
    const image = page.getByAltText('Saved postcard');
    await expect(image).toBeVisible();
    expect(
        await image.evaluate((img: HTMLImageElement) => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(img, 0, 0, 100, 50);
            return new Set(ctx.getImageData(0, 0, 100, 50).data).size;
        })
    ).toBeGreaterThan(10);
    await picture(page, 'stage-postcard');
});
