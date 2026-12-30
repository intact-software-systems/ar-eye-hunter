import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    place,
    worldFile
} from './studio-controls.ts';

test('resize and rotate two creations around their anchor, undo, redo and reload', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await place(page);
    await button(page, 'Make copies').click();
    await button(page, 'Place 3 copies').click();
    await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
    await button(page, 'Creation 1').nth(1).click();
    await button(page, 'Group').click();
    await button(page, 'Move group').click();
    await button(page, 'More tools').click();
    const size = page.getByRole('combobox', { name: 'Group size' });
    await size.selectOption('0.5', { timeout: 2500 });
    await button(page, 'Rotate').click();
    await expect(button(page, 'Place')).toBeEnabled();
    const expand = button(page, 'Expand tools');
    if (await expand.isVisible()) {
        const bounds = (await expand.boundingBox())!;
        const hide = (await button(page, 'Hide tools').boundingBox())!;
        const overlapX = Math.min(bounds.x + bounds.width, hide.x + hide.width) - Math.max(bounds.x, hide.x);
        const overlapY = Math.min(bounds.y + bounds.height, hide.y + hide.height) - Math.max(bounds.y, hide.y);
        expect(Math.min(overlapX, overlapY)).toBeLessThanOrEqual(0);
    }
    await picture(page, 'resize-group');
    await button(page, 'Place').click();
    await button(page, 'Undo').click();
    await button(page, 'Show tools').click();
    await button(page, 'Move group').click();
    await button(page, 'More tools').click();
    await expect(size).toHaveValue('1');
    await button(page, 'Cancel').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    const group = world.objects.filter((o) => o.group);
    expect(group).toHaveLength(2);
    expect(group.map((o) => o.scale)).toEqual([.5, .5]);
    expect(group.map((o) => o.turns)).toEqual([1, 1]);
});
