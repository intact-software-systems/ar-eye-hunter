import { expect, test } from '@playwright/test';

import { button, place, worldFile } from './studio-controls.ts';

test('save and reopen a drawing that rings on arrival', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Advanced rules · 0').click();
    await button(page, 'Add rule').click();
    await page.getByLabel('When').selectOption('Creation arrives');
    await page.getByLabel('Then').selectOption('Play sound');
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Bell');
    await button(page, 'Save rule').click();
    await expect(page.getByText(/When another creation arrives, play Bell/)).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].rules).toMatchObject([{
        trigger: 'Creation arrives',
        actions: [{ kind: 'Play sound', sound: 'Bell' }]
    }]);
});
