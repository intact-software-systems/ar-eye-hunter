import { expect, test } from '@playwright/test';

import { findSpot } from '../../../apps/fjordfall/src/world/release/find-spot.ts';
import { hasDrawingAndWater } from './rendering-checks.ts';
import { button, drawBoot, picture, worldFile } from './studio-controls.ts';

test('step ashore with a moving boot and keep both drawing tables independent', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'More tools').click();
    await button(page, 'Pose').click();
    await button(page, 'Keep movement').click();
    await button(page, 'Play in world').click();
    const ashore = button(page, 'Step ashore in new Archipelago');
    await expect(ashore).toBeVisible({ timeout: 3000 });
    await ashore.click();
    await expect(button(page, 'Edit world')).toBeVisible();
    await picture(page, 'boot-ashore');
    await expect.poll(async () =>
        page.evaluate(hasDrawingAndWater, {
            bytes: (await page.screenshot()).toString('base64'),
            drawing: 'boot' as const,
            minimumWater: 0
        }), { timeout: 7000 }).toBe(true);
    await button(page, 'Edit world').click();
    await button(page, 'Edit creation').click();
    const name = page.getByLabel('Object name');
    await name.fill('Lagoon boot');
    await name.press('Enter');
    await button(page, 'Apply changes').click();
    await button(page, 'Build tools').click();
    const draw = page.getByRole('banner').getByRole('button', { name: 'Draw', exact: true });
    await draw.click();
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.terrain?.landscape).toBe('Archipelago');
    expect(world.sketch).toEqual(original.sketch);
    expect(world.objects).toHaveLength(1);
    const [copy] = world.objects;
    expect(copy.name).toBe('Lagoon boot');
    expect(copy.sketch).toEqual(original.sketch);
    expect(copy.parts).toMatchObject([{ whole: true, ability: 'Automatic', clip: { name: 'Bob' } }]);
    expect(findSpot({ ...world, objects: [] }, { pending: copy, exact: true }, 'Land')).toEqual(copy);
    await button(page, 'Fjordfall · 0 objects').click();
    await draw.click();
    expect((await worldFile(page)).world).toEqual(original);
});
