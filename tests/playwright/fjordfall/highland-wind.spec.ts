import { expect, test, type Page } from '@playwright/test';

import { advanceFrames } from './rendering-checks.ts';
import { button } from './studio-controls.ts';

// Count the berry cloth and golden seed heads between the controls, independent of antialiasing.
async function hillside(page: Page, name: string) {
    const frame = await page.screenshot({ path: test.info().outputPath(name + '.png'), scale: 'css' });
    return page.evaluate(async (bytes) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + bytes;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data, width } = context.getImageData(0, 0, image.width, image.height);
        let cloth = 0, seeds = 0;
        for (let y = 100; y < 660; y++) {
            for (let x = 54; x < width - 54; x++) {
                const i = (y * width + x) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                if (x > 124 && x < width - 124 && r > 115 && r > g * 1.6 && b > g * 1.25) {
                    cloth++;
                }
                if (y > 315 && r > 186 && g > 130 && r > g + 8 && g > b + 60) {
                    seeds++;
                }
            }
        }
        return { cloth, seeds };
    }, frame.toString('base64'));
}

test('a silent walk in the Highlands sends seeds towards the sail without opening a task', async ({ page }) => {
    const start = new Date('2026-01-01T12:00:00Z');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: start });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await page.getByLabel('Ambient wildlife').selectOption('Off');
    await button(page, 'Close').click();
    await button(page, 'Choose world').click();
    await page.getByRole('checkbox', { name: 'Meet residents' }).uncheck();
    await button(page, 'Highlands').click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await page.clock.pauseAt(new Date(start.getTime() + 120000));
    await advanceFrames(page, 2);
    const still = await hillside(page, 'still');
    await page.keyboard.down('w');
    await advanceFrames(page, 12);
    const breeze = await hillside(page, 'breeze');
    await advanceFrames(page, 16);
    await page.keyboard.up('w');
    const approach = await hillside(page, 'approach');
    await advanceFrames(page, 10);
    const caught = await hillside(page, 'caught');
    await advanceFrames(page, 22);
    const settled = await hillside(page, 'settled');
    expect(still.cloth).toBeGreaterThan(150);
    expect(breeze.seeds).toBeGreaterThan(still.seeds + 50);
    expect(approach.cloth).toBeGreaterThan(still.cloth);
    expect(settled.seeds).toBeLessThan(breeze.seeds);
    expect(caught.cloth).toBeLessThan(settled.cloth);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(button(page, 'Edit world')).toBeInViewport();
});
