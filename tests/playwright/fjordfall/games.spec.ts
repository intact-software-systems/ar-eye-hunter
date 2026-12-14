import { expect, test } from '@playwright/test';
import { button, picture } from './studio-controls.ts';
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

test('cancel replacing a custom game with no objects, then edit a rescue', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Build').click();
    await button(page, 'Games').click();
    await button(page, 'Create game').click();
    await page.getByLabel('Instructions', { exact: true }).fill('Protect my course');
    page.once('dialog', (dialog) => dialog.dismiss());
    await button(page, 'Race').click();
    await expect(page.getByLabel('Instructions', { exact: true })).toHaveValue('Protect my course', { timeout: 2000 });
    page.once('dialog', (dialog) => dialog.accept());
    await button(page, 'Rescue').click();
    await expect(page.getByLabel('Stranded trout objective')).toHaveValue('Collect');
    await button(page, 'Enter world').click();
    await expect(page.getByText(/Rescue the trout/)).toBeVisible();
    await picture(page, 'rescue');
});
