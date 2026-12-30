import { expect, test } from '@playwright/test';
import { setAbility } from '../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createTerrain } from '../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../apps/fjordfall/src/world/fjord-world.ts';

import { button, drawDragon, picture, place, worldFile } from './studio-controls.ts';

test('Build distinguishes changing movement, adjusting an ability and previewing a copy', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await picture(page, 'flight-choices');
    const settings = page.getByRole('group', { name: 'Ability settings for this creation' });
    await expect.soft(settings.getByRole('button', { name: 'Fly' })).toBeInViewport({ ratio: .98, timeout: 1000 });
    await expect.soft(button(page, 'Preview a flying copy')).toBeInViewport({ ratio: .98, timeout: 1000 });
    await button(page, 'Fly').click();
    await expect(button(page, 'Keep ability')).toBeVisible();
    await expect(button(page, 'Add wings')).toBeVisible();
    await button(page, 'Close settings').click();
    await button(page, 'Powers').click();
    await expect(page.getByRole('group', { name: 'Movement', exact: true })).toContainText(/Fly.*wings/, {
        timeout: 1000
    });
    await button(page, 'Fly').click();
    await expect(button(page, 'Apply changes')).toBeVisible();
});

test('preview a flying trout and dismiss the experiment without disturbing the drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    const original = await worldFile(page);
    await button(page, 'Close').click();
    const offer = button(page, 'Preview a flying copy');
    await offer.click({ timeout: 3000 });
    await expect(page.getByLabel('Fly preview')).toBeInViewport({ ratio: .98 });
    await button(page, 'Pause preview').click();
    await picture(page, 'try-flight');
    await button(page, 'Back to abilities').click();
    await expect(offer).toBeFocused();
    await button(page, 'Hide copy suggestion').click();
    await expect(offer).toHaveCount(0);
    await expect(button(page, 'Abilities')).toHaveAttribute('aria-pressed', 'true');
    expect((await worldFile(page)).world).toEqual(original.world);
});

test('keep a separately named flying copy beside the original, undo and reopen offline', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Preview a flying copy').click();
    await page.getByLabel('Copy name').fill('Sky whale', { timeout: 2500 });
    await button(page, 'Keep both').click();
    await expect(button(page, 'Sky whale')).toBeVisible();
    await button(page, 'Undo').click();
    await expect(button(page, 'Sky whale')).toHaveCount(0);
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(2);
    const [original, copy] = world.objects;
    expect(original.abilities).toBeUndefined();
    expect(original.variationFamily).toBeTruthy();
    expect(copy.variationFamily).toBe(original.variationFamily);
    expect(copy.id).not.toBe(original.id);
    expect(copy.abilities?.enabled).toContain('Fly');
    expect(copy.name).toBe('Sky whale');
});

test('try two paddles on a dragon without changing the original', async ({ page }) => {
    await drawDragon(page);
    await place(page);
    await button(page, 'Preview a flying copy').click();
    await button(page, 'Paddle').click({ timeout: 2500 });
    await expect(page.getByText('Two paddles')).toBeVisible();
    await expect(page.getByLabel('Swimming preview')).toBeVisible();
    await picture(page, 'paddle');
    await button(page, 'Back to abilities').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    expect(world.objects[0].parts).toBeUndefined();
});

test('a flyer and a swimmer can share one island with separate edits', async ({ page }) => {
    const world = {
        ...createWorld('bay'),
        name: 'Northwind'.repeat(5),
        terrain: createTerrain('Archipelago', 256, 715),
        sketch: createTrout()
    };
    const flyer = { ...setAbility(createObject(world, 'flyer', { x: 0, z: 6 }), 'Fly', true), height: 4, name: 'Sky' };
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByLabel('Import world').setInputFiles({
        name: 'island.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ ...world, objects: [flyer] }))
    });
    for (const label of ['Sky', 'Preview a driving copy', 'Paddle']) {
        await button(page, label).click({ timeout: 3500 });
    }
    await page.getByLabel('Copy name').fill('Sea');
    await page.setViewportSize({ width: 320, height: 568 });
    const preview = page.getByRole('dialog', { name: 'Copy preview' });
    await picture(page, 'copy-destination');
    for (const name of ['Back to abilities', 'Keep both']) {
        await expect.soft(button(page, name)).toBeInViewport({ ratio: .98, timeout: 1000 });
    }
    await expect(preview.getByText('Adds a copy to ' + world.name, { exact: false })).toBeInViewport({
        ratio: .98,
        timeout: 1500
    });
    expect(await preview.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await button(page, 'Keep both').click();
    await expect(button(page, 'Sea')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const [air, water] = (await worldFile(page)).world.objects;
    expect(air.name).toBe('Sky');
    expect(air.abilities?.enabled).toContain('Fly');
    expect(water.swim?.mode).toBe('Free swim');
    expect(water.abilities).toBeUndefined();
    expect(water.variationFamily).toBe(air.variationFamily);
});
