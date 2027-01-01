import { expect, test } from '@playwright/test';
import {
    button,
    drawSquare,
    worldFile
} from './studio-controls.ts';

test('reconnect a split body from left to right and undo the whole join', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Eraser').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + 3.5 * step;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y - 13 * step);
    await page.mouse.down();
    await page.mouse.move(x, y + 13 * step);
    await page.mouse.up();
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Shape by touch']) {
        await button(page, name).click();
    }
    await button(page, 'More').click();
    await page.getByLabel('Shape gesture').selectOption('Soft join');
    await button(page, 'More').click();
    const model = page.getByLabel('Creation workshop', { exact: true });
    await model.click();
    for (let i = 0; i < 6; i++) {
        await model.press('ArrowRight');
    }
    await expect(page.getByRole('status').filter({ hasText: 'Across 6' })).toBeVisible();
    await model.press('Enter');
    await button(page, 'Done').click();
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(Object.keys(item.sketch.overrides).length).toBeGreaterThan(0);
});
