import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('rehearse a trick and watch the parade in its own offline world', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await button(page, 'Start drawing').click();
    await button(page, 'Home screen').click();
    await button(page, 'Choose world').click();
    await button(page, 'Festival of Inventions').click();
    expect((await page.getByLabel('Festival event').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await button(page, 'Add Spin').click();
    await button(page, 'Perform').click();
    await expect(page.getByRole('status').filter({ hasText: 'Spin' })).toBeVisible();
    await button(page, 'Stop show').click();
    await picture(page, 'rehearsal');
    await page.getByLabel('Festival event').selectOption('Great Flying Parade');
    await page.getByLabel('Flight width').fill('5');
    await button(page, 'Watch parade').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities?.route.some((point) => point.x === 5)).toBe(true);
});
for (const name of ['Impossible Race', 'Delivery Challenge', 'Wonderful Machine']) {
    test('launch ' + name + ' from the festival', async ({ page }) => {
        await page.goto('/');
        for (const action of ['Start drawing', 'Home screen', 'Choose world', 'Festival of Inventions']) {
            await button(page, action).click();
        }
        await page.getByLabel('Festival event').selectOption(name);
        if (name === 'Wonderful Machine') {
            await button(page, 'Start machine').click();
            await button(page, 'Link factory').click();
            await expect(page.getByText('Small · Cart full')).toBeVisible({ timeout: 45000 });
            await expect(button(page, 'Send cart')).toBeInViewport({ ratio: 1 });
            return;
        }
        await page.getByLabel('Travel by').selectOption('Fly');
        await page.getByLabel('Course direction').selectOption('Left');
        await button(page, 'Start practice').click();
        await expect(button(page, 'Exit Trout')).toBeVisible();
        await button(page, 'Edit world').click();
        const { world } = await worldFile(page);
        expect(world.game?.seconds).toBe(0);
        expect(world.objects.some((o) => o.x === -1)).toBe(true);
    });
}

test('preview an invitation and open only a local exhibition', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Home screen', 'Choose world', 'Festival of Inventions']) {
        await button(page, action).click();
    }
    await page.getByLabel('Festival event').selectOption('Grand Exhibition', { timeout: 3000 });
    await expect(page.getByText(/Watch.*Build together/)).toBeVisible();
    await button(page, 'Visit solo').click();
    await button(page, 'Edit world').click();
    await button(page, 'Worlds').click();
    await button(page, 'Together').click();
    await button(page, 'Host').click();
    await expect(button(page, 'Share copy')).toBeVisible();
});

test('play Night of Lights without music by default', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Home screen', 'Choose world', 'Festival of Inventions']) {
        await button(page, action).click();
    }
    await page.getByLabel('Festival event').selectOption('Night of Lights', { timeout: 3000 });
    await button(page, 'Visit at night').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.terrain?.night).toBe(true);
    expect(world.objects[0].rules[0].actions.map((a) => a.kind)).toEqual(['Light up']);
});
