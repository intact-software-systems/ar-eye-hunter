import { expect, test } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

test('place a workshop creation in another local world via My library', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Abilities').click();
    await button(page, 'Springboard').click();
    await button(page, 'Keep ability').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    const library = page.getByText('My library', { exact: true });
    await library.click();
    await button(page, 'Save creation').click();
    await expect(button(page, 'Place a copy')).toBeVisible();
    await button(page, 'New world').click();
    await expect(button(page, 'Try the trout')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await library.click();
    }
    await button(page, 'Place a copy').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects).toMatchObject([{ abilities: { enabled: ['Bounce'] } }]);
});

test('edit an autosaved layered model in a new world without changing the original', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Layers').click();
    await button(page, 'Duplicate layer').click();
    await page.getByRole('combobox', { name: 'Layer depth' }).selectOption('3');
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('River marker');
    await name.press('Enter');
    const depth = page.getByRole('slider', { name: /Depth/ });
    await depth.press('ArrowRight');
    const originalDepth = await depth.inputValue();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue('River marker');
    await button(page, 'Worlds').click();
    const library = page.getByText('My library', { exact: true });
    await library.click();
    const original = page.getByRole('article').filter({ hasText: 'River marker' });
    await expect(original).toBeVisible();
    await button(page, 'New world').click();
    await expect(button(page, 'Try the trout')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await library.click();
    }
    const edit = original.getByRole('button', { name: 'Edit autosaved copy' });
    await expect(edit).toBeEnabled();
    await original.evaluate((card) => card.scrollIntoView({ block: 'center' }));
    await picture(page, 'autosaved-library');
    await edit.click();
    await expect(depth).toHaveValue(originalDepth);
    await name.fill('Branch marker');
    await name.press('Enter');
    await button(page, 'Draw').click();
    await button(page, 'Layers').click();
    await expect(page.getByRole('combobox', { name: 'Layer depth' })).toHaveValue('3');
    await button(page, 'Delete layer').click();
    await button(page, 'Done').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Fjordfall · 0 objects · 2').click();
    await expect(name).toHaveValue('River marker');
    await expect(depth).toHaveValue(originalDepth);
    await button(page, 'Draw').click();
    await button(page, 'Layers').click();
    await expect(page.getByRole('combobox', { name: 'Layer depth' })).toHaveValue('3');
});

for (const action of ['Keep as version', 'Save draft']) {
    test(`reuse the autosaved design after ${action} without duplicating the saved version`, async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Try the trout').click();
        await button(page, 'Make 3D').click();
        await expect(button(page, 'Saved')).toBeVisible();
        await button(page, 'Worlds').click();
        const library = page.getByText('My library', { exact: true });
        await library.click();
        await expect(button(page, 'Edit autosaved copy')).toBeVisible();
        await expect(button(page, 'Back up library')).toBeDisabled();
        if (action === 'Save draft') {
            await page.getByLabel('Save in folder').fill('River fish');
        }
        await button(page, action).click();
        const folder = action === 'Save draft' ? 'River fish' : 'My creations';
        await expect(page.getByRole('heading', { name: folder })).toBeVisible();
        await expect(button(page, 'Back up library')).toBeEnabled();
        await expect(button(page, 'Edit autosaved copy')).toHaveCount(0);
        await button(page, 'Close').click();
        await button(page, 'Place in world').click();
        await button(page, 'Place').click();
        await expect(button(page, 'Saved')).toBeVisible();
        await page.reload();
        await button(page, 'Worlds').click();
        await library.click();
        await expect(button(page, 'Review placements')).toBeVisible();
        await expect(button(page, 'Edit a copy')).toHaveCount(1);
        await expect(button(page, 'Edit autosaved copy')).toHaveCount(0);
        await button(page, 'Review placements').click();
        await expect(page.getByRole('checkbox', { name: /v1 · current/ })).toBeVisible();
    });
}
