import { expect, test } from '@playwright/test';

import { button, place, worldFile } from './studio-controls.ts';

test('paint a rotor, protect it and replay its animation without saving a pose', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await place(page);
    await button(page, 'Parts').click();
    await page.getByLabel('Select painted columns').click();
    await page.getByLabel('Part name').fill('Rotor');
    await button(page, 'Create part').click();
    await button(page, 'Spin').click();
    for (let i = 0; i < 2; i++) {
        await button(page, 'Preview clip').click();
        await button(page, 'Stop preview').click();
    }
    await button(page, 'Lock').click();
    await expect(button(page, 'Unlock')).toBeEnabled();
    await button(page, 'Hide').click();
    await expect(button(page, 'Show')).toBeEnabled();
    await button(page, 'Show').click();
    const { world } = await worldFile(page);
    const rotor = world.objects[0].parts?.[0];
    expect(rotor).toMatchObject({ name: 'Rotor', hidden: false, locked: true, clip: { name: 'Spin' } });
    expect(rotor?.blocks).toHaveLength(54);
    expect(rotor).not.toHaveProperty('pose');
});
