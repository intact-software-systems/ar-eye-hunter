import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('slow and freeze solo play without queuing actions or changing saved settings', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Launch as…',
            'Vehicle',
            'Fjordfall · 0 objects',
            'Start driving'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    const speed = page.getByRole('combobox', { name: 'Play speed' });
    const menu = button(page, 'Play menu');
    await expect(speed).toBeHidden();
    await expect(button(page, 'Shots')).toBeHidden();
    await menu.press('Enter');
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await menu.click();
    await expect(speed).toHaveValue('1', { timeout: 2000 });
    await speed.focus();
    await speed.selectOption('0.25');
    await expect(menu).toBeFocused();
    await menu.click();
    await expect(speed).toHaveValue('0.25');
    await speed.selectOption('0');
    await expect(page.getByText('Frozen', { exact: true })).toBeVisible();
    await expect(button(page, 'Exit Creation 1')).toBeHidden();
    await page.keyboard.down('w');
    await page.keyboard.press('e');
    await picture(page, 'frozen');
    await button(page, 'Resume').click({ timeout: 1500 });
    await page.keyboard.up('w');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
    await menu.click();
    await speed.selectOption('0');
    await page.keyboard.press('e');
    await menu.click();
    await speed.selectOption('1');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await menu.click();
    await speed.selectOption('0.25');
    await menu.click();
    await button(page, 'Reset').click();
    await menu.click();
    await expect(speed).toHaveValue('1');
    expect((await speed.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Escape');
    await button(page, 'Edit world').click();
    await expect(speed).toHaveCount(0);
});
