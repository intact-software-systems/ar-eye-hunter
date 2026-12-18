import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('try two bodies on the same drawing, cancel and undo without changing its paint', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    for (const step of ['Start drawing', 'Try the trout', 'Make 3D']) {
        await button(page, step).click();
    }
    const original = (await worldFile(page)).world;
    await page.keyboard.press('Escape');
    await button(page, 'Shape').click();
    await button(page, 'Shape family').click({ timeout: 2500 });
    const dialog = page.getByRole('dialog', { name: 'Shape family' });
    const choice = dialog.getByLabel('Body style');
    await choice.selectOption('Vessel');
    await expect(button(page, 'Use body')).toBeDisabled();
    await choice.selectOption('Fish');
    await dialog.getByText('Cancel').click();
    await button(page, 'Shape family').click();
    await choice.selectOption('Vehicle');
    await expect(dialog.getByLabel('Family preview')).toBeInViewport({ ratio: .99 });
    await button(page, 'Use body').click();
    await expect(dialog).toBeHidden();
    await button(page, 'Undo').click();
    await button(page, 'Shape family').click();
    await choice.selectOption('Vehicle');
    for (const step of ['Use body', 'Place in world', 'Place']) {
        await button(page, step).click();
    }
    const changed = (await worldFile(page)).world.objects[0];
    expect(changed.sketch.grid).toEqual(original.sketch.grid);
    expect(changed.sketch).not.toEqual(original.sketch);
    expect(changed.surface).toBeUndefined();
});
