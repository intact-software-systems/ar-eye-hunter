import { expect, test } from '@playwright/test';

import {
    button,
    drawInQuickWorld,
    picture,
    worldFile
} from './studio-controls.ts';

test('compare nearby placement surfaces, recover a missing surface and place once', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Place in world').click();
    const x = page.getByRole('spinbutton', { name: 'X', exact: true });
    const height = page.getByRole('spinbutton', { name: 'Height' });
    await page.getByRole('checkbox', { name: 'Grid snap' }).check();
    await page.getByRole('spinbutton', { name: 'Z', exact: true }).fill('10');
    await expect(button(page, 'Place')).toBeDisabled();
    await button(page, 'Water').click();
    await expect.soft(page.getByText(/Choose a landscape with water/)).toBeVisible({ timeout: 1000 });
    await expect(button(page, 'Place')).toBeDisabled();
    await button(page, 'Land').click({ timeout: 2500 });
    expect.soft(Number.isInteger(Number(await x.inputValue()))).toBe(true);
    expect(Math.abs(Number(await x.inputValue()))).toBeGreaterThan(5);
    await button(page, 'Road').click();
    expect(Math.abs(Number(await x.inputValue()))).toBeLessThan(1);
    await button(page, 'Air').click();
    await expect(height).toHaveValue('4');
    await button(page, 'Water').click();
    await expect(page.getByText(/Choose a landscape with water/)).toBeVisible();
    await expect(height).toHaveValue('4');
    await button(page, 'Land').click();
    await expect(height).toHaveValue('0');
    await button(page, 'Air').click();
    await expect(button(page, 'Place')).toBeInViewport({ ratio: .98 });
    await picture(page, 'air-spot');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Undo').click();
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
    await expect(page.getByText('Water spot found. Adjust or place.')).toBeVisible();
    await picture(page, 'water-spot');
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
});
