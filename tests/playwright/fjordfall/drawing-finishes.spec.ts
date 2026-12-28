import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('compare three finishes on a drawn boot and reopen its plush paint offline', async ({ page, context }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    await button(page, 'Make 3D').click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();

    await button(page, 'Paint').click();
    await button(page, 'Magic paint').press('Enter');
    const compare = button(page, 'Compare');
    await compare.click();
    await expect(compare).toHaveAttribute('aria-pressed', 'true');
    const choices = page.getByRole('group', { name: 'Choose a finish to enlarge' });
    await expect(choices.getByRole('button')).toHaveCount(3, { timeout: 1500 });
    for (const finish of ['Clay', 'Plush', 'Toy plastic']) {
        await expect(button(page, finish)).toBeInViewport({ ratio: 1 });
    }
    await picture(page, 'boot-finishes');
    const plush = button(page, 'Plush');
    await plush.click();
    await expect(plush).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Keep paint').click();
    await button(page, 'Undo').click();
    await button(page, 'Magic paint').press('Enter');
    await expect(plush).toHaveAttribute('aria-pressed', 'false');
    await plush.click();
    await button(page, 'Keep paint').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();

    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await page.reload();
    const boot = (await worldFile(page)).world.objects[0];
    expect(boot.sketch.grid).toEqual(original.grid);
    expect(boot.sketch.palette).toEqual(original.palette);
    await button(page, 'Close').click();
    await button(page, 'Enter world').click();
    await button(page, 'Actions for Creation 1').click();
    await button(page, 'Edit creation').click();
    await button(page, 'Paint').click();
    await button(page, 'Magic paint').press('Enter');
    await expect(plush).toHaveAttribute('aria-pressed', 'true');
});

test('empty eyedropper explains the selected colour before any marks', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colours and surfaces').click();
    const dialog = page.getByRole('dialog', { name: 'Colours and surfaces' });
    await expect(dialog.getByText('Colours and surfaces', { exact: true })).toBeVisible({ timeout: 1500 });
    await expect(dialog.getByText(/from the palette/)).toBeVisible();
    await expect(button(page, 'Save favourite')).toBeEnabled();
});
