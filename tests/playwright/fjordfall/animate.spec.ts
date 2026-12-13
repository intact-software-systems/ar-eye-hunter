import { expect, test } from '@playwright/test';

import { button, worldFile } from './studio-controls.ts';

test('animate a whole fish without selecting blocks, undo and place it', async ({ page }) => {
    await page.goto('/#studio');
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
    await page.goto('/#studio');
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

test('discard then keep a drag as a single undoable animation', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Animate').click();
    for (const action of ['Discard recording', 'Keep recording']) {
        await button(page, 'Record movement').click();
        const box = (await page.getByLabel('Motion surface').boundingBox())!;
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 55, y - 30, { steps: 6 });
        await page.mouse.up();
        await button(page, 'Replay recording').click();
        await button(page, action).click();
        await expect(button(page, 'Preview clip')).toHaveCount(action === 'Keep recording' ? 1 : 0);
    }
    await button(page, 'Undo').click();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    const { world } = await worldFile(page);
    const clip = world.objects[0].parts?.[0].clip;
    expect(clip?.name).toBe('Recorded');
    expect(clip?.keys.at(-1)?.translation[0]).toBeGreaterThan(0);
});

test('draw and correct a route on the landscape before enabling Move', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Animate').click();
    await expect(page.getByText('Place your creation to draw a path.')).toBeVisible();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await button(page, 'Animate').click();
    await button(page, 'Draw path').click();
    const surface = page.getByLabel('Motion surface');
    const box = (await surface.boundingBox())!;
    const x = box.width / 2, y = box.height * .56;
    await surface.click({ position: { x: x - 40, y } });
    await button(page, 'Cancel path').click();
    await button(page, 'Draw path').click();
    await expect(button(page, 'Save path')).toBeDisabled();
    await surface.click({ position: { x: x + 40, y } });
    await surface.click({ position: { x: x + 60, y } });
    await expect(page.getByLabel('Route point 2')).toBeVisible();
    await button(page, 'Undo point').click();
    await expect(page.getByLabel('Route point 2')).toHaveCount(0);
    await button(page, 'Save path').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities?.enabled).toContain('Move');
    expect(world.objects[0].abilities?.route).toHaveLength(1);
});

test('leaving the workshop drops the recording surface without affecting the draft', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Animate').click();
    await button(page, 'Record movement').click();
    await expect(page.getByLabel('Motion surface')).toBeVisible();
    await button(page, 'Draw').click();
    await button(page, 'Create').click();
    await expect(page.getByLabel('Motion surface')).toHaveCount(0);
    await button(page, 'Animate').click();
    await expect(button(page, 'Record movement')).toBeVisible();
    await expect(button(page, 'Preview clip')).toHaveCount(0);
});
