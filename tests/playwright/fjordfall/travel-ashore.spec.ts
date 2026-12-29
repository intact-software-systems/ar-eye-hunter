import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('one swimmer can walk, rise and return to the lake', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Bring to life',
            'Walk',
            'Keep for later',
            'Bring to life',
            'Fly',
            'Keep for later',
            'Bring to life',
            'Swim',
            'Choose world',
            'Archipelago',
            'Release fish',
            'Become fish'
        ]
    ) {
        await button(page, name).click();
    }
    const walk = button(page, 'Walk ashore');
    await expect(walk).toBeInViewport({ ratio: .98 });
    await walk.click();
    await expect(button(page, 'Map')).toHaveText('Map', { timeout: 1800 });
    await expect(button(page, 'Swim again')).toBeVisible();
    await button(page, 'Home screen').click();
    await button(page, 'Continue').click();
    await expect(button(page, 'Swim again')).toBeVisible();
    await page.keyboard.down('w');
    await page.keyboard.down('r');
    await page.waitForTimeout(800);
    await page.keyboard.up('r');
    await page.keyboard.up('w');
    await picture(page, 'flight');
    await button(page, 'Swim again').click();
    await expect(button(page, 'Map')).toContainText('Swim to…');
    await expect(walk).toBeVisible();
    await button(page, 'Return to shore').click();
    await button(page, 'Edit world').click();
    const { world } = await worldFile(page);
    expect(world.objects).toHaveLength(1);
    const [fish] = world.objects;
    expect(fish.swim).toBeDefined();
    expect(fish.travelDesign?.gait?.kind).toBe('Walk');
    expect(fish.travelDesign?.wings).toBeDefined();
});
