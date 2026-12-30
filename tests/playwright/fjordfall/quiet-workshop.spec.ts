import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

test('the sculpture gets a stable way back and a single primary placement action', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, action).click();
    }
    for (const [width, height, minimum] of [[390, 780, .75], [320, 568, .68], [568, 320, .65], [1366, 768, .75]]) {
        await page.setViewportSize({ width, height });
        await expect(page.getByLabel('Object name')).toBeVisible();
        expect((await page.getByLabel('Object name').boundingBox())!.width).toBeGreaterThanOrEqual(72);
        const scene = page.getByLabel('Creation workshop', { exact: true });
        const box = (await scene.boundingBox())!;
        expect(box.width * box.height / (width * height)).toBeGreaterThanOrEqual(minimum);
        const back = button(page, 'Back one stage');
        expect((await back.boundingBox())!.y).toBeLessThan(44);
        await expect(page.locator('.workshop-actions > button.primary:visible')).toHaveAccessibleName('Play in world');
        await expect(page.getByRole('button', { name: /Save & fly copy/ })).toBeHidden();
        for (const name of ['Shape', 'Paint', 'Parts', 'Powers', 'Play in world', 'Choose spot']) {
            await expect(button(page, name)).toBeInViewport({ ratio: .98 });
        }
        await picture(page, 'workshop-' + width);
    }
    await button(page, 'Powers').click();
    await expect(page.getByRole('button', { name: /Save & fly copy/ })).toBeVisible();
    await button(page, 'Hide tools').click();
    await button(page, 'Choose spot').click();
    await expect(button(page, 'Preview')).toBeVisible();
    await expect(button(page, 'Place here')).toBeVisible();
});
