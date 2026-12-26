import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

for (const approach of ['Build a sled', 'Make a shelter']) {
    test(approach + ' beneath the northern lights', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        await button(page, 'Settings').click();
        await page.getByLabel('Graphics quality').selectOption('Low');
        await button(page, 'Close').click();
        await button(page, 'Choose world').click();
        await button(page, 'Discovery trails').click();
        await page.getByLabel('Destination', { exact: true }).selectOption('The Northern Wilderness');
        await page.getByLabel('Approach').selectOption(approach);
        await button(page, 'Explore').click();
        await expect(button(page, 'Edit world')).toBeVisible();
        await page.waitForTimeout(900);
        await picture(page, 'start');
        await page.mouse.move(192, 407);
        await page.mouse.down();
        await page.mouse.move(192, 308, { steps: 8 });
        await picture(page, 'aurora');
        await page.mouse.move(192, 407, { steps: 8 });
        await page.mouse.up();
        await button(page, 'Camera').click();
        await picture(page, 'chase');
        await page.keyboard.down('w');
        try {
            if (approach === 'Make a shelter') {
                await expect(button(page, 'Interact with Warm shelter')).toBeVisible({ timeout: 8000 });
            }
            else {
                await expect(button(page, 'Drop Rescue sled')).toBeVisible({ timeout: 8000 });
            }
        }
        finally {
            await page.keyboard.up('w');
        }
        if (approach === 'Make a shelter') {
            await button(page, 'Interact with Warm shelter').click();
        }
        await picture(page, 'arrival');
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects.filter((item) => item.name === 'Snow track')).toHaveLength(12);
    });
}
