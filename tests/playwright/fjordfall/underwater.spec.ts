import { expect, test } from '@playwright/test';

import {
    button,
    changePlaySpeed,
    picture
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

test('reef sunlight moves with play and stays still in freeze and reduced motion', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' && /shader|webgl/i.test(message.text())) {
            errors.push(message.text());
        }
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByLabel('Graphics quality').selectOption('High');
    for (const name of ['Close', 'Build', 'Games', 'Underwater adventure', 'Enter world']) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Underwater · 2.4 m deep/)).toBeVisible();
    await picture(page, 'sunlit-reef');
    async function sample() {
        await button(page, 'Photo mode').click();
        const values = await page.getByLabel('Photo preview').evaluate((node: HTMLCanvasElement) => {
            const { width, height } = node;
            const pixels = node.getContext('2d')!.getImageData(0, 0, width, height).data;
            const samples: number[] = [];
            for (let y = 81; y < 98; y++) {
                for (let x = 15; x < 85; x += 2) {
                    samples.push(pixels[4 * (Math.floor(y * height / 100) * width + Math.floor(x * width / 100)) + 1]);
                }
            }
            return samples;
        });
        await button(page, 'Back to freeze').click();
        return values;
    }
    async function advance() {
        await button(page, 'Resume').click();
        const clock = page.getByText(/· \d+s/).first();
        await expect(clock).toBeVisible();
        for (let i = 0; i < 2; i++) {
            await expect(clock).not.toHaveText(await clock.innerText(), { timeout: 15000 });
        }
        await changePlaySpeed(page, '0');
        return sample();
    }
    await changePlaySpeed(page, '0');
    const start = await sample();
    expect(await sample()).toEqual(start);
    const moved = await advance();
    expect(errors).toEqual([]);
    expect(moved.reduce((sum, n, i) => sum + Math.abs(n - start[i]), 0) / start.length).toBeGreaterThan(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await advance();
    expect(await advance()).toEqual(still);
});
