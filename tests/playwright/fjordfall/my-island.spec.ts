import { expect, test } from '@playwright/test';

import { meet } from './meet-friends.ts';
import { button, picture, worldFile } from './studio-controls.ts';

test('display a drawing on my island and visit its home offline without exporting the private link', async ({ page }) => {
    await meet(page, 'River');
    await button(page, 'Send home').click();
    await button(page, 'Close').click();
    await button(page, 'Edit world').click();
    const home = await worldFile(page);
    await page.goto('/');
    await page.reload();
    await button(page, 'Choose world').click();
    await button(page, 'My island').click();
    const display = button(page, 'Display River');
    await display.click();
    await expect(display).toBeDisabled();
    await button(page, 'Remove display 1').click();
    await display.click();
    await picture(page, 'choose-exhibit');
    const backLines = await button(page, 'Back').evaluate((element) => {
        const text = document.createRange();
        text.selectNodeContents(element);
        return text.getClientRects().length;
    });
    expect(backLines).toBe(1);
    await button(page, 'Create island').click();
    await expect(button(page, 'Worlds')).toContainText('My island');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    const travel = button(page, 'Travel to Fjordfall');
    await expect(travel).toBeInViewport({ ratio: .98 });
    await picture(page, 'exhibit');
    await travel.click();
    await button(page, 'Back to My island').click();
    await expect(travel).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.name).toBe('My island');
    const exhibited = world.objects.filter((item) => item.name === 'River');
    expect(exhibited).toHaveLength(1);
    const { grid, overrides } = exhibited[0].sketch;
    expect([...grid, ...Object.values(overrides)]).toEqual(expect.arrayContaining([2, 3, 15]));
    expect(world).not.toHaveProperty('portals');
    expect(JSON.stringify(world)).not.toContain(home.world.id);
});

test('choose a return landmark and recognise the gallery copy offline', async ({ page }) => {
    await meet(page, 'River');
    for (const action of ['Send home', 'Close', 'Edit world', 'Worlds']) {
        await button(page, action).click();
    }
    await page.goto('/');
    await page.reload();
    for (const action of ['Choose world', 'My island', 'Display River', 'Create island']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Worlds')).toContainText('My island');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'My island').click();
    const landing = page.getByLabel('Arrive beside');
    await expect(landing).toBeVisible({ timeout: 2000 });
    await landing.selectOption('exhibit-0');
    await expect(page.getByText('Snapshot · Travel to Fjordfall for the original.')).toBeVisible();
    await button(page, 'Visit island').click();
    await page.keyboard.down('w');
    await expect(button(page, 'Travel to Fjordfall')).toBeVisible();
    await page.keyboard.up('w');
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'My island').click();
    await expect(landing).toHaveValue('exhibit-0');
});

test('add a village stage and fly a copy from its berth', async ({ page }) => {
    await meet(page, 'River');
    for (const action of ['Send home', 'Close', 'Edit world', 'Worlds']) {
        await button(page, action).click();
    }
    await page.goto('/');
    await page.reload();
    for (const action of ['Choose world', 'My island', 'Display River']) {
        await button(page, action).click();
    }
    await page.getByLabel('Display 1 role').selectOption('Fly', { timeout: 2000 });
    await page.getByLabel('Village square').check();
    await button(page, 'Create island').click();
    await expect(button(page, 'Worlds')).toContainText('My island');
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'My island').click();
    await page.getByLabel('Arrive beside').selectOption('exhibit-0');
    await button(page, 'Visit island').click();
    await expect(button(page, 'Exit River')).toBeVisible();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects.filter((item) => item.name === 'River')).toHaveLength(1);
    expect(world.objects.some((item) => item.name === 'Stage')).toBe(true);
});

test('exhibit two library saves together and add a keepsake later', async ({ page }) => {
    await page.goto('/#studio');
    for (const action of ['Ideas', 'Use starter', 'Make 3D', 'Place in world', 'Place']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await page.getByLabel('Import library file').isVisible()) {
        await page.getByText('My library', { exact: true }).click();
    }
    await page.getByLabel('Library name', { exact: true }).fill('Silver trout');
    await button(page, 'Save creation').click();
    await page.getByRole('article').filter({ hasText: 'Silver trout' }).getByRole('button', {
        name: 'Save next version'
    }).click();
    await expect(
        page.getByLabel('Past version').locator('option')
            .last()
    ).toContainText('First save');
    await page.goto('/');
    await page.reload();
    await button(page, 'Choose world').click();
    await button(page, 'My island').click();
    await button(page, 'Saved creations').click({ timeout: 2000 });
    await button(page, 'Silver trout · 1').click();
    await button(page, 'Creation 1 · 2').click();
    await button(page, 'Remove display 1').click();
    await button(page, 'Silver trout · 1').click();
    await button(page, 'Create island').click();
    await expect(button(page, 'Worlds')).toContainText('My island');
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'My island').click();
    await page.getByLabel('Keepsake').selectOption('Tree');
    await button(page, 'Add to current island').click();
    await expect(button(page, 'Worlds')).toContainText('My island');
    const { world } = await worldFile(page);
    expect(world.objects.filter((item) => item.id.startsWith('exhibit-'))).toHaveLength(2);
    expect(world.objects.some((item) => item.name === 'Tree')).toBe(true);
    expect(JSON.stringify(world)).not.toContain('libraryVersion');
});
