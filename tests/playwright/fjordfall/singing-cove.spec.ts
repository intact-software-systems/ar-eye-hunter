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

test('find the cloud and open the rain garden twice', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/#studio');
    page.once('dialog', (dialog) => dialog.accept());
    for (const name of ['Build', 'Games', 'Sandbox', 'Enter world']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Quick build')).toBeVisible();
    await page.keyboard.down('w');
    const cove = button(page, 'Interact with Singing Cove');
    await expect(cove).toBeVisible({ timeout: 45000 });
    await expect(cove).toBeHidden();
    await page.keyboard.up('w');
    await page.mouse.move(620, 165);
    await page.mouse.down();
    await page.mouse.move(227, 205, { steps: 8 });
    await page.mouse.up();
    await picture(page, 'tracks');
    await page.keyboard.down('w');
    const start = button(page, 'Start Rain');
    await expect(start).toBeVisible({ timeout: 12000 });
    await page.keyboard.up('w');
    await picture(page, 'garden');
    await start.click({ trial: true, position: { x: 14, y: 20 }, timeout: 3000 });
    for (let i = 0; i < 2; i++) {
        await start.click();
        const stop = button(page, 'Stop Rain');
        await expect(stop).toBeVisible();
        await picture(page, 'bloom-' + i);
        await stop.click();
        await expect(start).toBeVisible();
    }
});
