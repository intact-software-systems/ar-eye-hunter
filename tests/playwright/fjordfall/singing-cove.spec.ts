import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

test('follow the shells to Singing Cove with sound muted and walk back', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Settings').click();
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await page.goto('/#studio');
    await page.reload();
    page.once('dialog', (dialog) => dialog.accept());
    for (const name of ['Build', 'Games', 'Sandbox', 'Enter world']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Quick build')).toBeVisible();
    await picture(page, 'harbour');
    await page.keyboard.down('w');
    await expect(button(page, 'Interact with Singing Cove')).toBeVisible({ timeout: 45000 });
    await page.keyboard.up('w');
    await picture(page, 'cave');
    await page.keyboard.down('w');
    const pearl = button(page, 'Interact with Royal pearl');
    await expect(pearl).toBeVisible({ timeout: 45000 });
    await page.keyboard.up('w');
    await pearl.click();
    await picture(page, 'pearl');
    await page.keyboard.down('s');
    await expect(button(page, 'Interact with Shell Harbour')).toBeVisible({ timeout: 45000 });
    await page.keyboard.up('s');
    await picture(page, 'home');
});
