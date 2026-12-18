import { expect, test } from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';

test('a hand-drawn companion grows through play and remembers its bloom without changing the world file', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Bring to life',
            'Make a friend',
            'Fjordfall · 0 objects',
            'Meet companion',
            'My companion',
            'Personality',
            'Grow together'
        ]
    ) {
        await button(page, name).click();
    }
    const growth = page.getByLabel('Creature growth');
    await expect(growth).toContainText('Sprout');
    await button(page, 'Pet').click();
    await button(page, 'Pet').click();
    await expect(growth).toContainText('Bud');
    await button(page, 'Greet').click();
    await button(page, 'Play').click();
    await expect(growth).toContainText('Bud');
    await button(page, 'High five').click();
    await expect(growth).toContainText('Bloom');
    await expect(button(page, 'Show original')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Personality']) {
        await button(page, name).click();
    }
    await expect(growth).toContainText('Bloom');
    await picture(page, 'bloom');
    await button(page, 'Show original').click();
    await expect(button(page, 'Grow together')).toBeEnabled();
    await button(page, 'Grow together').click();
    await expect(growth).toContainText('Bloom');
    for (const name of ['Back', 'Close', 'Edit world']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    expect(world.objects[0]).not.toHaveProperty('growth');
});
