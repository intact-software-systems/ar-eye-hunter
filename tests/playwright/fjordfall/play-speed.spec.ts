import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';

test('slow and freeze solo play without queuing actions or changing saved settings', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Try the trout',
            'Make 3D',
            'Bring to life',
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
    await expect(speed).toHaveValue('1', { timeout: 2000 });
    await speed.focus();
    await speed.selectOption('0.25');
    await expect(speed).toBeFocused({ timeout: 1000 });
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
    await speed.selectOption('0');
    await page.keyboard.press('e');
    await speed.selectOption('1');
    await expect(button(page, 'Exit Creation 1')).toBeVisible();
    await speed.selectOption('0.25');
    await button(page, 'Reset').click();
    await expect(speed).toHaveValue('1');
    expect((await speed.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await button(page, 'Edit world').click();
    await expect(speed).toHaveCount(0);
});
