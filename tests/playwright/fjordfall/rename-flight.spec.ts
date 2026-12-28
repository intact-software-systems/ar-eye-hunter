import { expect, test } from '@playwright/test';

import { button, drawDragon, worldFile } from './studio-controls.ts';

test('name both wings before trying flight and keep the names through Back', async ({ page }) => {
    await drawDragon(page);
    for (const name of ['Make 3D', 'Parts', 'Find pairs']) {
        await button(page, name).click();
    }
    const name = page.getByRole('dialog', { name: 'Find pairs' }).getByLabel('Part name');
    const flap = button(page, 'Try flapping');
    await name.fill('Moon');
    await expect(flap).toBeVisible({ timeout: 1200 });
    await button(page, 'B: Right wing').click();
    await name.fill('Sun');
    await button(page, 'Join').click();
    await expect(flap).toBeHidden();
    await button(page, 'Split').click();
    await button(page, 'Leave out').click();
    await expect(flap).toBeHidden();
    await button(page, 'Include').click();
    await button(page, 'Nudge right').click();
    await expect(flap).toBeHidden();
    await button(page, 'Nudge left').click();
    await flap.click();
    await button(page, 'Back').click();
    await expect(name).toHaveValue('Sun');
    await expect(button(page, 'A: Moon')).toBeVisible();
    await flap.click();
    await button(page, 'Keep flight').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const dragon = (await worldFile(page)).world.objects[0];
    expect(dragon.parts?.map((part) => part.name)).toEqual(['Moon', 'Sun']);
});
