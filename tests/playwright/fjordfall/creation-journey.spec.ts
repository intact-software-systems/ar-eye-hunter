import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('return from swimming and placement without losing the drawing', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Swim']) {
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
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
    for (
        const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Fly', 'Take control', 'Climb', 'Turn left']
    ) {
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
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Fly',
            'Keep for later',
            'Bring to life',
            'Swim'
        ]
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

test('resume a parked swim after changing stages and reloading offline', async ({ page, context }) => {
    await page.goto('/#studio');
    for (
        const label of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Swim',
            'Stay nearby',
            'Choose world',
            'Archipelago',
            'Turn fish'
        ]
    ) {
        await button(page, label).click();
    }
    await button(page, 'Position').click();
    const location = page.getByLabel('Release position');
    await expect(location).toContainText('90°');
    await button(page, 'Back to Shape').click();
    await button(page, 'Draw').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Place in water')).toBeVisible();
    await button(page, 'Home screen').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await button(page, 'Continue').click();
    await button(page, 'Place in water').click();
    await button(page, 'Position').click();
    await expect(location).toContainText('90°');
    await expect(page.getByRole('dialog')).toContainText('Stay nearby');
    await button(page, 'Cancel').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.reload();
    await expect(button(page, 'Bring to life')).toBeVisible();
});

test('choose movement in 3D even with expanded paper tools', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    for (const name of ['Make 3D', 'Pose', 'Place drawing', 'Build', 'Guide']) {
        await expect(button(page, name)).toBeInViewport({ ratio: 1, timeout: 1700 });
    }
    await expect(button(page, 'Animate')).toBeHidden();
    await button(page, 'Make 3D').click();
    await button(page, 'Bring to life').click();
    await expect(button(page, 'Swim')).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Bring to life')).toBeVisible();
});

for (
    const [motion, world, action] of [
        ['Float', 'Archipelago', 'Set sail'],
        ['Stay still', 'Fjordfall · 0 objects', 'Visit building']
    ]
) {
    test('choose float or still from Bring to life · ' + motion, async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', motion, 'Back']) {
            await button(page, name).click({ timeout: 5000 });
        }
        await expect(button(page, motion)).toBeFocused();
        await button(page, motion).click();
        await button(page, world).click();
        await expect(button(page, action)).toBeEnabled();
    });
}

test('use browser Back on paper and continue the same drawing', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await page.goBack();
    await button(page, 'Continue').click({ timeout: 4000 });
    await expect(button(page, 'Make 3D')).toBeVisible();
});

test('Escape from Swim returns one step to the movement choices', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Bring to life', 'Swim']) {
        await button(page, name).click();
    }
    await page.keyboard.press('Escape');
    await expect(button(page, 'Make a friend')).toBeVisible();
});

test('Returning through 3D resumes a parked swim before offering a fresh one', async ({ page }) => {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Back to Shape',
            'Draw',
            'Make 3D',
            'Place in water'
        ]
    ) {
        await button(page, name).click();
    }
    await expect(page.getByLabel('Move fish in water')).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(button(page, 'Bring to life')).toBeEnabled();
});
