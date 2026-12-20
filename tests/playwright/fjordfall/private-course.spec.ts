import { expect, test } from '@playwright/test';

import { button, hasDrawingAndWater, worldFile } from './studio-controls.ts';

for (const power of ['Stay', 'Walk', 'Crawl', 'Swim', 'Fly', 'Drive', 'Float']) {
    test('Try it previews ' + power + ' and returns to the same private drawing', async ({ page }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        await button(page, 'Blank world').click();
        for (const action of ['Try the trout', 'Make 3D', 'Powers']) {
            await button(page, action).click();
        }
        const name = page.getByLabel('Object name', { exact: true });
        await name.fill('Ripple');
        await name.blur();
        const choice = button(page, power);
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await button(page, 'Try it').click();
        await expect(button(page, 'Restart')).toBeVisible();
        if (power === 'Swim') {
            await expect(button(page, 'Dive')).toBeVisible();
            await expect(button(page, 'Rise')).toBeVisible();
            await expect.poll(async () =>
                page.evaluate(hasDrawingAndWater, {
                    bytes: (await page.screenshot()).toString('base64'),
                    drawing: 'trout' as const
                })
            ).toBe(true);
        }
        else if (power === 'Stay') {
            await expect(button(page, 'Camera')).toBeVisible();
            await expect(button(page, 'Exit Ripple')).toBeHidden();
        }
        else {
            await expect(button(page, 'Exit Ripple')).toBeVisible();
            if (power === 'Walk' || power === 'Crawl') {
                const show = button(page, 'Show controls');
                if (await show.isVisible()) {
                    await show.click();
                }
                await expect(page.getByRole('note', { name: 'Movement controls' })).toContainText(power.toLowerCase());
            }
            else if (power === 'Fly') {
                await expect(button(page, 'Ascend')).toBeVisible();
            }
            else {
                await page.keyboard.down('w');
                await expect(page.getByText(/^[1-9]\d* km\/h$/)).toBeVisible();
                await page.keyboard.up('w');
            }
        }
        await button(page, 'Back').click();
        await expect(name).toHaveValue('Ripple');
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        const { world } = await worldFile(page);
        expect(world.terrain?.landscape).toBe('Blank world');
        expect(world.objects).toEqual([]);
    });
}
