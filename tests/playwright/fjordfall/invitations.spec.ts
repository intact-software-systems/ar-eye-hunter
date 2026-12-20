import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('pack a real basket for a village delivery, then undo it', async ({ page }) => {
    await page.goto('/');
    for (const label of ['Choose world', 'Little Fjord Village', 'Quick build']) {
        await button(page, label).click();
    }
    await page.getByText('Village', { exact: true }).click();
    await button(page, 'Pack a picnic basket').click({ timeout: 3000 });
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects.find((item) => item.name === 'Picnic basket')?.abilities?.enabled).toContain('Pick up');
});

test('keep a picnic after Pip crosses and revisit the blanket offline', async ({ page, context }) => {
    await page.goto('/');
    for (const label of ['Choose world', 'Little Fjord Village', 'Quick build']) {
        await button(page, label).click();
    }
    await page.getByText('Village', { exact: true }).click();
    await button(page, 'Lay a pine plank').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Resume play').click();
    const picnic = button(page, 'Keep the picnic at the market');
    await expect.poll(async () => {
        await button(page, 'Quick build').click();
        await page.getByText('Village', { exact: true }).click();
        if (await picnic.isVisible()) {
            return true;
        }
        await button(page, 'Back').click();
        return false;
    }, { timeout: 35000, intervals: [1500] }).toBe(true);
    await picnic.click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects.filter((item) => item.name === 'Picnic blanket')).toHaveLength(1);
});
