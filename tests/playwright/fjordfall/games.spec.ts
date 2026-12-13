import { expect, test } from '@playwright/test';
import { button } from './studio-controls.ts';
test('play an editable race, finish and restart', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Race').click();
    await expect(page.getByLabel('Time limit')).toHaveValue('90');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Pass the blue gates/)).toBeVisible();
    await page.keyboard.down('w');
    await expect(page.getByText(/solo won/)).toBeVisible({ timeout: 18000 });
    await page.keyboard.up('w');
    await button(page, 'Reset').click();
    await expect(page.getByText(/solo won/)).toBeHidden();
});
