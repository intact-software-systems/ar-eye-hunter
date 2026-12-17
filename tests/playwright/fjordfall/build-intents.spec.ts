import { expect, test } from '@playwright/test';

import { button, place } from './studio-controls.ts';

test('choose a Build intent and return to that list from the editor', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    await expect(button(page, 'Deselect')).toBeInViewport();
    await button(page, 'Deselect').click();
    await expect(button(page, 'Objects')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Landscape').click();
    await expect(page.getByLabel('Landscape type')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await button(page, 'Done').click();
    await expect(button(page, 'Objects')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Games').click();
    await expect(button(page, 'Create game')).toBeVisible();
    await expect(button(page, 'Creation 1')).toHaveCount(0);
    await button(page, 'Done').click();
    await expect(button(page, 'Objects')).toHaveAttribute('aria-pressed', 'true');

    for (const [intent, tool] of [['Machines', 'Motor'], ['Rules', 'Add rule'], ['Objects', 'Abilities']]) {
        await button(page, intent).click();
        const creation = button(page, 'Creation 1');
        await creation.click();
        await expect(button(page, tool)).toBeVisible();
        await button(page, 'Deselect').click();
        await expect(creation).toBeFocused();
        await expect(button(page, intent)).toHaveAttribute('aria-pressed', 'true');
    }
});

for (const [intent, action] of [['Machines', 'Edit creation'], ['Rules', 'Duplicate']]) {
    test('return to ' + intent + ' after cancelling ' + action, async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Try the trout').click();
        await place(page);
        await button(page, 'Deselect').click();
        await button(page, intent).click();
        const creation = button(page, 'Creation 1');
        await creation.click();
        if (action === 'Duplicate') {
            await button(page, 'Shape').click();
        }
        await button(page, action).click();
        await button(page, 'Cancel').click();
        await button(page, 'Deselect').click();
        await expect(creation).toBeFocused();
        await expect(button(page, intent)).toHaveAttribute('aria-pressed', 'true');
    });
}

test('return to the same keyboard selection among repeated names', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await place(page);
    await button(page, 'Repeat').click();
    await button(page, 'Scatter').click();
    await page.getByRole('combobox', { name: 'Copies' }).selectOption('24');
    await page.getByRole('combobox', { name: 'Radius' }).selectOption('24');
    await page.getByLabel('Repeat preview').click();
    await page.getByRole('button', { name: /Place \d+ copies/ }).click();
    await button(page, 'Deselect').click();

    const rows = button(page, 'Creation 1');
    expect(await rows.count()).toBeGreaterThan(9);
    const last = rows.last();
    await last.scrollIntoViewIfNeeded();
    await last.press('Enter');
    await expect(button(page, 'Deselect')).toBeFocused();
    await expect(button(page, 'Shape')).toBeInViewport({ ratio: .98 });
    await button(page, 'Deselect').click();
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: .98 });
});
