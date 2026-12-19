import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('return from swimming and placement without losing the drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Bring to life' });
    await expect(dialog.getByRole('button', { name: 'Back', exact: true })).toBeInViewport({ ratio: .98 });
    await page.goBack();
    await expect(button(page, 'Make a friend')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
    await button(page, 'Build').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Cancel').click();
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Make 3D')).toBeVisible();
});

test('go straight from paper to a parked preview and resume it offline', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Place drawing').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Back one stage').click();
    await expect(button(page, 'Make 3D')).toBeVisible();
    await button(page, 'Build').click();
    await expect(button(page, 'Place')).toBeVisible();
    await button(page, 'Home screen').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('button', { name: /^Continue/ }).first().click();
    await expect(button(page, 'Place')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button(page, 'Bring to life')).toBeVisible();
});

test('steer a flight rehearsal, reset it and leave the original in Shape', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Fly', 'Take control', 'Climb', 'Turn left']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Turn left')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Restart preview').click();
    await expect(button(page, 'Turn left')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Cancel').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
});

test('give a flying drawing a swimming copy without deleting its wings', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Fly', 'Keep for later', 'Bring to life', 'Swim']
    ) {
        await button(page, name).click();
    }
    await expect(page.getByText(/Rise to fly/)).toBeVisible();
    for (const name of ['Choose world', 'Archipelago', 'Release fish', 'Edit world']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    const fish = world.objects.at(-1)!;
    expect(fish.swim?.mode).toBe('Free swim');
    expect(fish.travelDesign?.wings).toBeDefined();
    expect(fish.abilities?.enabled ?? []).not.toContain('Fly');
});
