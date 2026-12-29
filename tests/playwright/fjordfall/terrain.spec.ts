import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

test('save a terrain stroke and undo it', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Nature').click();
    await page.getByLabel('Landscape type').selectOption('Sky Islands');
    await page.getByLabel('World size').selectOption('2000');
    await button(page, 'Create terrain').click();
    await expect(page.getByLabel('Terrain X')).toBeHidden({ timeout: 1500 });
    await expect(button(page, 'Apply brush')).toBeInViewport({ ratio: .98 });
    await picture(page, 'ground-brush');
    await page.getByText('Coordinates', { exact: true }).click();
    await expect(page.getByLabel('Terrain X')).toBeInViewport({ ratio: .98, timeout: 1200 });
    await picture(page, 'ground-precision');
    await page.getByLabel('Terrain X').fill('-16');
    await button(page, 'Apply brush').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.terrain?.size).toBe(2000);
    expect(Object.keys(world.terrain!.edits).length).toBeGreaterThan(0);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world.terrain?.edits).toEqual({});
});

test('preview terrain without editing the world and keep creations through replacement and undo', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Deselect').click();
    await button(page, 'Nature').click();
    await button(page, 'Create terrain').click();
    const brush = page.getByRole('combobox', { name: 'Brush', exact: true });
    for (const control of [brush, button(page, 'Apply brush')]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await button(page, 'Landmarks').click();
    await button(page, 'Close').click();
    await expect(page.getByLabel('Day cycle')).toBeHidden();
    await button(page, 'Details').click();
    await page.getByLabel('Day cycle').selectOption('10');
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    expect(original.objects).toHaveLength(1);
    await page.getByLabel('Landscape type').selectOption('Archipelago');
    await button(page, 'Preview terrain').click();
    const preview = page.getByRole('dialog', { name: 'Terrain preview' });
    await expect(preview.getByRole('img', { name: 'Archipelago landscape' })).toBeInViewport();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Preview terrain')).toBeFocused();
    expect((await worldFile(page)).world).toEqual(original);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.terrain?.dayCycleMinutes).toBeUndefined();
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    await button(page, 'Preview terrain').click();
    await button(page, 'Replace terrain').click();
    await expect(button(page, 'Saved')).toBeVisible();
    expect((await worldFile(page)).world).toEqual({
        ...original,
        terrain: { ...original.terrain, landscape: 'Archipelago' }
    });
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world).toEqual(original);
});

test('Cancel map preserves the designer settings and discards paint', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Design your world').click();
    await expect(page.getByLabel('World seed')).toBeHidden();
    await expect(page.getByLabel('Day cycle')).toBeHidden();
    await button(page, 'Details').click();
    await page.getByLabel('World seed').fill('84');
    await page.getByLabel('Day cycle').selectOption('10');
    await button(page, 'Draw map').click();
    await button(page, 'Hills').click();
    await page.getByLabel('Paint world map').press('Space');
    await button(page, 'Cancel map').click();
    await expect(page.getByLabel('World seed')).toHaveValue('84');
    await expect(page.getByLabel('Preview light')).toBeVisible();
    await button(page, 'Create world').click();
    const { world } = await worldFile(page);
    expect(world.terrain).toMatchObject({ seed: 84, dayCycleMinutes: 10 });
    expect(world.terrain?.generation?.map).toBeUndefined();
});

test('explain a stranded swimmer in the terrain preview and allow cancellation', async ({ page }) => {
    await page.goto('/');
    for (
        const action of [
            'Choose world',
            'Blank world',
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Swim in new Archipelago'
        ]
    ) {
        await button(page, action).click();
    }
    await expect(button(page, 'Dive')).toBeVisible();
    await button(page, 'Edit world').click();
    if (await button(page, 'Deselect').count()) {
        await button(page, 'Deselect').click();
    }
    const original = (await worldFile(page)).world;
    await button(page, 'Close').click();
    await button(page, 'Nature').click();
    await page.getByLabel('Landscape type').selectOption('Blank world');
    await button(page, 'Preview terrain').click();
    await button(page, 'Replace terrain').click();

    const preview = page.getByRole('dialog', { name: 'Terrain preview' });
    await expect(preview.getByRole('alert')).toContainText('Choose deeper open water.');
    await expect(button(page, 'Cancel')).toBeInViewport({ ratio: 1 });
    await button(page, 'Cancel').click();
    await expect(button(page, 'Preview terrain')).toBeFocused();
    expect((await worldFile(page)).world).toEqual(original);
});
