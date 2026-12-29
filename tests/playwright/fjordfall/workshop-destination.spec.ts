import { expect, test } from '@playwright/test';
import { button, picture, worldFile } from './studio-controls.ts';

test('choose a world by its name or stay here without starting animation', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const name of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D']) {
        await button(page, name).click();
    }
    const world = button(page, 'Change world · Fjordfall');
    await expect(world).toBeInViewport({ ratio: .98, timeout: 2500 });
    await picture(page, 'destination');
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(world).toBeInViewport({ ratio: .98 });
    await expect(button(page, 'Place preview')).toBeInViewport({ ratio: .98 });
    await picture(page, 'destination-wide');
    await world.click();
    await button(page, 'Cancel').click();
    await world.click();
    await button(page, 'Archipelago').click();
    await button(page, 'Keep here · Visit building').click();
    await button(page, 'Edit world').click();
    const { world: arrival } = await worldFile(page);
    expect(arrival.name).toContain('Archipelago');
    expect(arrival.objects).toHaveLength(1);
});
