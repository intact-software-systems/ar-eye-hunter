import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    drawInQuickWorld,
    worldFile
} from './studio-controls.ts';

for (const steps of [['More tools', 'Pose', 'Choose how to play'], ['Make 3D', 'Play in world']]) {
    test(steps[0] + ' offers a smaller copy for shallow water before launch', async ({ page }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        await drawInQuickWorld(page, 'Archipelago');
        await button(page, 'Draw mine').click();
        await drawBoot(page);
        for (const name of steps) {
            await button(page, name).click();
        }
        const swim = button(page, 'Swim now');
        await expect(swim).toHaveAccessibleDescription(/50% for shallow water/);
        await expect(page.getByText(/50% for shallow water/)).toBeInViewport({ ratio: .98 });
        await swim.click();
        await expect(button(page, 'Dive')).toBeVisible();
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.objects).toMatchObject([{ scale: .5, swim: { mode: 'Free swim' } }]);
    });
}
