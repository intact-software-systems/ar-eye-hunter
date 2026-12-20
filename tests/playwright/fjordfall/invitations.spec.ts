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

test('try a motor, remove only the motor and take a quiet break offline', async ({ page, context }) => {
    await page.goto('/');
    async function open() {
        await button(page, 'Quick build').click();
        await page.getByText('Village', { exact: true }).click();
    }
    await button(page, 'Choose world').click();
    await button(page, 'Little Fjord Village').click();
    for (const label of ['Add glint and garden', 'Set out workshop wheel', 'Fit wheel motor', 'Reset wheel motor']) {
        await open();
        await button(page, label).click({ timeout: 4500 });
        await expect(button(page, 'Saved')).toBeVisible();
        await button(page, 'Resume play').click();
    }
    await open();
    await button(page, 'Quiet village').click();
    await expect(button(page, 'Show residents')).toBeEnabled();
    await expect(button(page, 'Fit wheel motor')).toHaveCount(0);
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Enter world').click();
    await open();
    await button(page, 'Show residents').click();
    await expect(button(page, 'Fit wheel motor')).toBeVisible();
    await button(page, 'Back').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects.some((item) => item.id === 'cliff-star')).toBe(true);
    expect(world.objects.some((item) => item.id === 'tide-garden')).toBe(true);
    expect(world.objects.find((item) => item.id === 'practice-wheel')?.parts?.[0].ability).toBe('Manual');
});
