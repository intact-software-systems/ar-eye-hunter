import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

for (const weather of ['Snow', 'Rain']) {
    test(weather + ' appears in frozen photos and moves only with play', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.goto('/');
        for (const name of ['Choose world', 'Design your world']) {
            await button(page, name).click();
        }
        await page.getByLabel('Landscape type').selectOption('Blank world');
        await page.getByLabel('Weather').selectOption(weather);
        for (const name of ['Create world', 'Build', 'Enter world']) {
            await button(page, name).click();
        }
        const speed = page.getByRole('combobox', { name: 'Play speed' });
        await expect(speed).toBeVisible();
        async function photo() {
            await button(page, 'Photo mode').click();
            const pixels = await page.getByLabel('Photo preview').evaluate((node: HTMLCanvasElement) => {
                const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, Math.floor(node.height * .2)).data;
                let hash = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                    if (pixels[i + 1] > 166 && pixels[i + 2] > 190) {
                        hash = (hash + i + pixels[i]) >>> 0;
                    }
                }
                return hash;
            });
            await button(page, 'Back to freeze').click();
            return pixels;
        }
        await picture(page, 'play-' + weather);
        await speed.selectOption('0');
        const first = await photo();
        expect(first).toBeGreaterThan(0);
        expect(await photo()).toBe(first);
        await button(page, 'Resume').click();
        await expect.poll(async () => {
            await speed.selectOption('0');
            const next = await photo();
            await button(page, 'Resume').click();
            return next !== first;
        }, { timeout: 12000 }).toBe(true);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await speed.selectOption('0');
        const still = await photo();
        await button(page, 'Resume').click();
        await speed.selectOption('0');
        expect(await photo()).toBe(still);
    });
}
