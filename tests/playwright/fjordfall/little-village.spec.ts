import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('build a village crossing, undo it and inspect the surviving deck offline', async ({ page, context }) => {
    await page.goto('/');
    for (const name of ['Choose world', 'Little Fjord Village', 'Quick build']) {
        await button(page, name).click();
    }
    await page.getByText('Village', { exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /Cover the water/ })).toBeVisible();
    await button(page, 'Lay a pine plank').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Resume play').click();
    await button(page, 'Quick build').click();
    await page.getByText('Village', { exact: true }).click();
    await expect(page.getByText('The basket can reach the market.')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects.some((item) => item.name === 'Pine plank')).toBe(true);
});
