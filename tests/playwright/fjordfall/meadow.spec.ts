import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button } from './studio-controls.ts';

test('grass sways at the Grasslands start and stays planted in reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await page.getByRole('checkbox', { name: 'Meet residents' }).uncheck();
    await button(page, 'Grasslands').click();
    await expect(button(page, 'Edit world')).toBeVisible();

    const first = await readGrassPhoto(page);
    const gust = new Set(await readGrassPhoto(page));
    expect.soft(first.length, 'Visible blades at spawn').toBeGreaterThan(30);
    expect(first.filter((pixel) => !gust.has(pixel)).length, 'Moving blade edges').toBeGreaterThan(5);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await readGrassPhoto(page);
    expect(still.length, 'Grass remains visible').toBeGreaterThan(30);
    const later = await readGrassPhoto(page);
    expect(later.length).toBe(still.length);
    expect(later.every((pixel, i) => pixel === still[i])).toBe(true);
});

async function readGrassPhoto(page: Page) {
    await page.evaluate(async () => {
        for (let frame = 0; frame < 16; frame++) {
            await new Promise(requestAnimationFrame);
        }
    });
    await page.getByRole('combobox', { name: 'Play speed' }).selectOption('0');
    await button(page, 'Photo mode').click();
    const blades = await page.getByLabel('Photo preview').evaluate((canvas: HTMLCanvasElement) => {
        // This dry strip excludes sky and distant water. Blades are deeper green than the yellow-green ground.
        const { width, height } = canvas;
        const pixels =
            canvas.getContext('2d')!.getImageData(0, Math.floor(height * .5), width, Math.floor(height * .3)).data;
        const mask: number[] = [];
        for (let i = 0; i < pixels.length; i += 4) {
            const green = pixels[i + 1];
            if (green > pixels[i] * 1.4 && green > pixels[i + 2] * 1.2) {
                mask.push(i / 4);
            }
        }
        return mask;
    });
    await button(page, 'Back to freeze').click();
    await button(page, 'Resume').click();
    return blades;
}
