import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('take one saved creation to the stage, skip its greeting and keep a still', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place']) {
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
    await page.goto('/');
    await page.reload();
    await button(page, 'My library').click();
    await button(page, 'Postcards').click();
    await button(page, 'Before and after').click();
    await page.getByRole('combobox', { name: 'Before' }).selectOption({ label: 'Sketch · Silver trout' });
    await expect(page.locator('.pair-preview')).toBeInViewport({ ratio: 1 });
    await button(page, 'Save pair').click();
    await expect(page.getByText('1 / 2')).toBeVisible();
    await page.context().setOffline(true);
    await page.reload();
    await button(page, 'My library').click();
    await button(page, 'Postcards').click();
    await expect(image).toHaveJSProperty('naturalWidth', 1200);
    await expect(image).toBeInViewport({ ratio: 1 });
    // The original trout spans 44 by 16 grid cells. Its full silhouette must survive the offline round trip.
    expect(
        await image.evaluate((img: HTMLImageElement) => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 600;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, 600, 600).data;
            let left = 600, right = 0, top = 600, bottom = 0;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i] === 255 && data[i + 1] === 249 && data[i + 2] === 234) {
                    continue;
                }
                const x = (i / 4) % 600, y = Math.floor(i / 2400);
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
            return [right - left + 1, bottom - top + 1];
        })
    ).toEqual([396, 144]);
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(image).toBeInViewport({ ratio: 1 });
});
