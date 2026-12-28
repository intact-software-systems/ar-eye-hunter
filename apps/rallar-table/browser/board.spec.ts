import { expect, test } from '@playwright/test';

import { checkersTitle } from './players.ts';
test('the rendered board colors match the playable squares in both orientations', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();

    for (const orientation of ['initial', 'rotated']) {
        if (orientation === 'rotated') {
            await page.getByRole('button', { name: 'Rotate board' }).click();
        }
        const screenshot = await canvas.screenshot();
        const colors = await page.evaluate(async (source) => {
            const image = new Image();
            image.src = source;
            await image.decode();
            const decoded = document.createElement('canvas');
            decoded.width = image.width;
            decoded.height = image.height;
            const pixels = decoded.getContext('2d');
            if (!pixels) {
                throw new Error('Cannot decode the rendered board');
            }
            pixels.drawImage(image, 0, 0);
            return Array.from({ length: 64 }, (_, index) => {
                const x = Math.floor((index % 8 + 0.1) * decoded.width / 8);
                const y = Math.floor((Math.floor(index / 8) + 0.1) * decoded.height / 8);
                const [red, green] = pixels.getImageData(x, y, 1, 1).data;
                return green > red ? 'dark' : 'light';
            });
        }, `data:image/png;base64,${screenshot.toString('base64')}`);
        expect(colors, orientation).toEqual([
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light',
            'dark',
            'light'
        ]);
    }
});
