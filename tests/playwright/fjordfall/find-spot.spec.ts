import { expect, test } from '@playwright/test';

import {
    button,
    drawInQuickWorld,
    picture,
    placementPrecision,
    worldFile
} from './studio-controls.ts';

test('compare nearby placement surfaces, recover a missing surface and place once', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await placementPrecision(page);
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    const height = page.getByRole('spinbutton', { name: 'Height' });
    await page.getByRole('checkbox', { name: 'Grid snap' }).check();
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('10');
    await expect(button(page, 'Place')).toBeDisabled();
    await button(page, 'Water').click();
    await expect(page.getByText('Make it swim?')).toBeVisible();
    await button(page, 'Keep as is').click();
    await expect(button(page, 'Place')).toBeEnabled();
    await button(page, 'Land').click({ timeout: 2500 });
    expect.soft(Number.isInteger(Number(await x.inputValue()))).toBe(true);
    expect(Math.abs(Number(await x.inputValue()))).toBeGreaterThan(5);
    await button(page, 'Road').click();
    expect(Math.abs(Number(await x.inputValue()))).toBeLessThan(1);
    await button(page, 'Air').click();
    await expect(height).toHaveValue('4');
    await button(page, 'Water').click();
    await expect(page.getByText('Water spot found. Adjust or place.')).toBeVisible();
    await expect(height).toHaveValue('0');
    await button(page, 'Land').click();
    await expect(height).toHaveValue('0');
    await button(page, 'Air').click();
    await expect(button(page, 'Place')).toBeInViewport({ ratio: .98 });
    await picture(page, 'air-spot');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Undo').click();
    await button(page, 'Show tools').click();
    await expect(page.getByText('Objects · 0')).toBeVisible();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ height: 4 }]);
});
test('find water for an arbitrary drawing in Archipelago', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Archipelago');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    await button(page, 'Water').click({ timeout: 2500 });
    await button(page, 'Keep as is').click();
    await expect(page.getByText('Water spot found. Adjust or place.')).toBeVisible();
    await picture(page, 'water-spot');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
});

test('a missing surface still blocks a valid old spot with tools closed and after reopening', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/');
    for (
        const step of [
            'Choose world',
            'Blank world',
            'Try the trout',
            'Make 3D',
            'Bring into my world',
            'Water',
            'More tools',
            'Hide tools'
        ]
    ) {
        await button(page, step).click();
    }
    await expect(button(page, 'Place here')).toBeDisabled({ timeout: 1500 });
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 1280, height: 800 }]) {
        await page.setViewportSize(size);
        await expect(page.getByText(/No clear water/)).toBeInViewport({ ratio: .98, timeout: 1500 });
        for (const action of ['Visit Archipelago', 'Cancel', 'Place here', 'More tools']) {
            await expect(button(page, action)).toBeInViewport({ ratio: .98, timeout: 1500 });
        }
    }
    await button(page, 'More tools').click();
    await button(page, 'Rotate').click();
    await expect(button(page, 'Place here')).toBeDisabled();
    await expect(button(page, 'Preview')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Place here')).toBeDisabled();
    await button(page, 'Land').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
});

test('a dry island offers a water visit without moving an existing creation to another world', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await drawInQuickWorld(page, 'Sky Islands');
    for (const step of ['Try the trout', 'Make 3D', 'Bring into my world', 'Water', 'More tools', 'Hide tools']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Visit Archipelago')).toBeVisible({ timeout: 1500 });
    await button(page, 'Try nearby land').click();
    await button(page, 'Place here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const original = (await worldFile(page)).world;
    for (const step of ['Close', 'Move again', 'Water', 'More tools', 'Hide tools']) {
        await button(page, step).click();
    }
    await expect(button(page, 'Move here')).toBeDisabled();
    await expect(button(page, 'Visit Archipelago')).toHaveCount(0);
    await button(page, 'Try nearby land').click();
    await button(page, 'Move here').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.id).toEqual(original.id);
    expect(world.objects.map((item) => item.id)).toEqual(original.objects.map((item) => item.id));
});
