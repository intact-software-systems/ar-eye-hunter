import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('the sculpture gets a stable way back and a single primary placement action', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, action).click();
    }
    const sizes = [
        [390, 780, .75],
        [320, 568, .68],
        [480, 320, .63],
        [568, 320, .65],
        [844, 390, .65],
        [820, 1180, .75],
        [1366, 768, .75]
    ];
    for (const [width, height, minimum] of sizes) {
        await page.setViewportSize({ width, height });
        await expect(page.getByLabel('Object name')).toBeVisible();
        expect((await page.getByLabel('Object name').boundingBox())!.width).toBeGreaterThanOrEqual(72);
        const scene = page.getByLabel('Creation workshop', { exact: true });
        const box = (await scene.boundingBox())!;
        expect(box.width * box.height / (width * height)).toBeGreaterThanOrEqual(minimum);
        const back = button(page, 'Back one stage');
        expect((await back.boundingBox())!.y).toBeLessThan(44);
        await expect(page.locator('.workshop-actions > button.primary:visible')).toHaveAccessibleName('Choose spot', {
            timeout: 1500
        });
        await expect(page.getByRole('button', { name: /Save & fly copy/ })).toBeHidden();
        for (
            const name of [
                'Undo',
                'Redo',
                'Pencil',
                'Sculpt',
                'Shape',
                'Paint',
                'Parts',
                'Powers',
                'Play in world',
                'Change world · Fjordfall',
                'Choose spot'
            ]
        ) {
            const action = button(page, name);
            await expect(action).toBeInViewport({ ratio: .98 });
            const reachable = await action.evaluate((element) => {
                const rect = element.getBoundingClientRect();
                const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
                return Math.min(rect.width, rect.height) >= 44 && element.contains(hit);
            });
            expect(reachable, name + ' at ' + width).toBe(true);
        }
        for (const name of ['Play in world', 'Change world · Fjordfall', 'Choose spot']) {
            const action = button(page, name);
            await expect(action.locator('svg')).toBeVisible({ timeout: 1500 });
            expect(
                await action.evaluate((node) =>
                    node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth
                )
            ).toBe(true);
        }
        const draw = (await button(page, 'Pencil').boundingBox())!;
        for (const tool of ['Pencil', 'Sculpt', 'Shape', 'Paint', 'Parts', 'Powers']) {
            const action = button(page, tool);
            const tile = (await action.boundingBox())!;
            expect(Math.abs(tile.width - draw.width), tool + ' width at ' + width).toBeLessThan(1);
            expect(Math.abs(tile.height - draw.height), tool + ' height at ' + width).toBeLessThan(1);
            await expect(action.locator('svg')).toBeVisible({ timeout: 1500 });
        }
        const powers = (await button(page, 'Powers').boundingBox())!;
        const placement = (await button(page, 'Choose spot').boundingBox())!;
        expect(powers.y + powers.height).toBeLessThanOrEqual(placement.y);
        await picture(page, 'workshop-' + width);
    }
    await button(page, 'Sculpt').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByLabel('Creation workshop', { exact: true })).toBeVisible();
    await button(page, 'Done').click();
    await expect(button(page, 'Pencil')).toBeVisible();
    await button(page, 'Powers').click();
    await expect(page.getByRole('button', { name: /Save & fly copy/ })).toBeVisible();
    await button(page, 'Hide tools').click();
    await button(page, 'Choose spot').click();
    await expect(button(page, 'Preview')).toBeVisible();
    await expect(button(page, 'Place here')).toBeVisible();
});
