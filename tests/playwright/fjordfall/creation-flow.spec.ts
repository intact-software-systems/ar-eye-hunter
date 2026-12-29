import { expect, test } from '@playwright/test';

import { button } from './studio-controls.ts';

for (
    const [width, height] of [[390, 844], [844, 390], [820, 1180], [1366, 768], [320, 568], [480, 320], [844, 480], [
        1024,
        1366
    ]]
) {
    test('follow the lower right edge from paper to one home at ' + width + ' × ' + height, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/');
        await button(page, 'Start drawing').click();
        await page.getByLabel('Drawing canvas').click();
        await expect.soft(button(page, 'Move & play')).toBeHidden({ timeout: 500 });
        await expect(button(page, 'Pose')).toBeHidden();
        for (const label of ['Make 3D', 'Place preview', 'Place here']) {
            if (label !== 'Place here') {
                const explore = button(page, 'Explore world');
                await expect(explore).toBeInViewport({ ratio: 1 });
                expect(await explore.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
            }
            const next = button(page, label);
            await expect(next).toBeInViewport({ ratio: .99 });
            const bounds = (await next.boundingBox())!;
            expect.soft(bounds.x + bounds.width, label).toBeGreaterThanOrEqual(width - 16);
            expect.soft(bounds.y + bounds.height, label).toBeGreaterThanOrEqual(height - 60);
            await next.click();
        }
        await expect(button(page, 'Draw another')).toBeVisible();
        await expect(button(page, 'Saved')).toBeVisible();
    });
}

test('go straight from a mark through 3D to live flight', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await page.getByLabel('Drawing canvas').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await button(page, 'Fly now').click();
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
});
