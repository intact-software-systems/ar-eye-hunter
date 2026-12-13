import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('animate a whole fish without selecting blocks, undo and place it', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Animate').click();
    await expect(page.getByLabel('Animate target')).toHaveValue('');
    await button(page, 'Bounce').click();
    await button(page, 'Preview clip').click();
    await button(page, 'Stop preview').click();
    await button(page, 'Undo').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Redo').click();
    await expect(button(page, 'Preview clip')).toBeVisible();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{ whole: true, ability: 'Automatic', clip: { name: 'Bounce' } }]);
});

test('pick a pivot on the fish and start when approached', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Animate').click();
    await button(page, 'Swing').click();
    await page.getByLabel('Start animation').selectOption('Approach');
    await button(page, 'Pick pivot').click();
    const surface = page.getByLabel('Motion surface');
    await surface.click({ position: { x: 5, y: 5 } });
    await expect(button(page, 'Use pivot')).toBeDisabled();
    await surface.click();
    await expect(page.getByLabel('Pivot marker')).toBeVisible();
    await button(page, 'Use pivot').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    expect(world.objects[0].parts).toMatchObject([{ whole: true, ability: 'Approach' }]);
});
