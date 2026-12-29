import { expect, test } from '@playwright/test';

import { failDatabaseOpen } from './fail-database-open.ts';
import { holdWorldSave } from './hold-world-save.ts';
import { button, picture, placementPrecision, worldFile } from './studio-controls.ts';

test('place a workshop creation in another local world via My library', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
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
    await expect(button(page, 'Draw mine')).toBeVisible();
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
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await button(page, 'Duplicate layer').click();
    await page.getByRole('combobox', { name: 'Layer depth' }).selectOption('3');
    await button(page, 'Done').click();
    await button(page, 'Make 3D').click();
    const name = page.getByLabel('Object name');
    await name.fill('River marker');
    await name.press('Enter');
    await button(page, 'Shape').click();
    const depth = page.getByRole('slider', { name: 'Thickness', exact: true });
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
    await expect(button(page, 'Draw mine')).toBeVisible();
    await button(page, 'Worlds').click();
    if (!await button(page, 'Save world').isVisible()) {
        await library.click();
    }
    const edit = original.getByRole('button', { name: 'Edit autosaved copy' });
    await expect(edit).toBeEnabled();
    await original.evaluate((card) => card.scrollIntoView({ block: 'center' }));
    await picture(page, 'autosaved-library');
    await edit.click();
    await button(page, 'Shape').click();
    await expect(depth).toHaveValue(originalDepth);
    await name.fill('Branch marker');
    await name.press('Enter');
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await expect(page.getByRole('combobox', { name: 'Layer depth' })).toHaveValue('3');
    await button(page, 'Delete layer').click();
    await button(page, 'Done').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByRole('button', { name: /^Save .*Fjordfall · 0 objects$/, disabled: false }).click();
    await expect(name).toHaveValue('River marker');
    await button(page, 'Shape').click();
    await expect(depth).toHaveValue(originalDepth);
    await button(page, 'Draw').click();
    await button(page, 'More tools').click();
    await button(page, 'Layers').click();
    await expect(page.getByRole('combobox', { name: 'Layer depth' })).toHaveValue('3');
});

for (const action of ['Keep as version', 'Save draft']) {
    test(`reuse the autosaved design after ${action} without duplicating the saved version`, async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Ideas').click();
        await button(page, 'Use starter').click();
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
        await placementPrecision(page);
        await page.getByRole('spinbutton', { name: 'X', exact: true }).fill('5');
        await button(page, 'Rotate').click();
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
        await button(page, 'Edit a copy').click();
        await button(page, 'Shape').click();
        await page.getByRole('slider', { name: 'Thickness', exact: true }).press('ArrowRight');
        await expect(button(page, 'Saved')).toBeVisible();
        await button(page, 'Worlds').click();
        if (!await button(page, 'Save world').isVisible()) {
            await library.click();
        }
        await button(page, 'Save next version').click();
        await expect(page.getByText('2 versions')).toBeVisible();
        await button(page, 'Review placements').click();
        await button(page, 'Select all placements').click();
        await button(page, 'Update selected').click();
        await expect(button(page, 'Saved')).toBeVisible();
        expect((await worldFile(page)).world.objects).toMatchObject([{ x: 5, turns: 1, sketch: { depth: 7 } }]);
    });
}

test('keep the same autosaved design in two tabs without duplicating versions', async ({ page, context }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await expect(button(page, 'Keep as version')).toBeVisible();

    const other = await context.newPage();
    await other.goto('/#studio');
    await expect(other.getByLabel('Object name')).toBeVisible();
    await button(other, 'Worlds').click();
    await other.getByText('My library', { exact: true }).click();
    await expect(button(other, 'Keep as version')).toBeVisible();
    await button(page, 'Keep as version').click();
    await expect(button(page, 'Edit a copy')).toHaveCount(1);
    await button(other, 'Keep as version').click();
    await expect(button(other, 'Keep as version')).toHaveCount(0);
    await expect(button(other, 'Edit a copy')).toHaveCount(1);
});

test('wait for the working drafts above Save creation before accepting a tap', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    const save = button(page, 'Save creation');
    await expect(button(page, 'Postcards')).toBeEnabled();
    await expect(page.getByText('Checking autosaves…')).toBeVisible();
    await expect(save).toBeDisabled({ timeout: 1500 });
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Keep as version')).toBeVisible();
    await save.click();
    await expect(button(page, 'Place a copy')).toBeVisible();
});

test('retrying an autosave read pauses Save creation and preserves the library name', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await failDatabaseOpen(page, 'fjordfall-workspaces', 'once');
    await page.getByText('My library', { exact: true }).click();
    const retry = button(page, 'Retry drafts');
    await expect(retry).toBeVisible();
    const name = page.getByLabel('Library name');
    await name.fill('River trout');
    await page.evaluate(holdWorldSave, false);
    await retry.click();
    const save = button(page, 'Save creation');
    await expect(save).toBeDisabled({ timeout: 1500 });
    await expect(page.getByText('Checking autosaves…')).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Keep as version')).toBeVisible();
    await expect(name).toHaveValue('River trout');
    await save.click();
    await expect(page.getByRole('article').filter({ hasText: 'River trout' })).toHaveCount(1);
});
