import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

test('the Grasslands windmill turns on the skyline and stops in reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByLabel('Graphics quality').selectOption('High');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await page.getByRole('checkbox', { name: 'Meet residents' }).uncheck();
    await button(page, 'Grasslands').click();
    const speed = page.getByLabel('Play speed');
    await expect(speed).toBeVisible();

    async function photographMill() {
        await page.evaluate(async () => {
            for (let frame = 0; frame < 16; frame++) {
                await new Promise(requestAnimationFrame);
            }
        });
        await speed.selectOption('0');
        await button(page, 'Photo mode').click();
        const skyline = await page.getByLabel('Photo preview').evaluate(readWindmillReds);
        await button(page, 'Back to freeze').click();
        await button(page, 'Resume').click();
        return skyline;
    }

    const first = await photographMill();
    const later = new Set(await photographMill());
    expect.soft(first.length, 'Red roof and sail bands above the meadow').toBeGreaterThan(200);
    expect(first.filter((pixel) => !later.has(pixel)).length, 'Sail bands move across the sky').toBeGreaterThan(60);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await photographMill();
    expect(still.length).toBeGreaterThan(200);
    expect(await photographMill()).toEqual(still);
});

function readWindmillReds(canvas: HTMLCanvasElement) {
    // At spawn the mill is right of centre, above the meadow. Exclude the red barn on the left.
    const { width, height } = canvas;
    const span = Math.floor(Math.min(width / 2, height / 4));
    const pixels = canvas.getContext('2d')!.getImageData(Math.floor(width / 2), 0, span, Math.floor(height / 4)).data;
    const red: number[] = [];
    for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 120 && pixels[i] > pixels[i + 1] + 55 && pixels[i] > pixels[i + 2] + 40) {
            red.push(i / 4);
        }
    }
    return red;
}
