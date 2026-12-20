import { expect, test } from '@playwright/test';
import { button, worldFile } from './studio-controls.ts';

test('undo and redo a traced stroke across reloads without exporting history', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Ideas').click();
    await button(page, 'Trace this').click();
    await expect(page.getByText('Trace over me')).toBeInViewport({ timeout: 1400 });
    await page.getByLabel('Drawing canvas').click();
    await expect(page.getByText('Trace over me')).toHaveCount(0);
    await button(page, 'Hide guide').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await expect(button(page, 'Undo')).toBeEnabled({ timeout: 3000 });
    await button(page, 'Undo').click();
    await expect(button(page, 'Try the trout')).toBeVisible();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await button(page, 'Redo').click();
    const { world } = await worldFile(page);
    expect(world.sketch.grid.filter(Boolean)).toHaveLength(1);
    expect(JSON.stringify(world)).not.toContain('drawingHistory');
});
