import { expect, test } from '@playwright/test';
import { computeVolume } from '../../../apps/fjordfall/src/drawing/extrusion.ts';
import { button, drawSquare, worldFile } from './studio-controls.ts';
test('pull a patch from the model and undo just that drag', async ({ page }) => {
    await drawSquare(page);
    await button(page, 'Make 3D').click();
    const before = (await worldFile(page)).world.sketch;
    await page.keyboard.press('Escape');
    await button(page, 'Shape').click();
    await button(page, 'Shape by touch').click({ timeout: 3000 });
    const model = page.getByLabel('Touch model');
    const box = (await model.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 32);
    await page.mouse.up();
    await expect(page.getByRole('status').filter({ hasText: 'Pull 2' })).toBeVisible();
    await button(page, 'Keep edit').click();
    expect((await worldFile(page)).world.sketch).toEqual(before);
    await page.keyboard.press('Escape');
    await button(page, 'Undo').click();
    await button(page, 'Redo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);

    expect(computeVolume(world.objects[0].sketch).count).toBeGreaterThan(computeVolume(before).count);
});

test('choose a patch by keyboard, adjust and cancel without editing', async ({ page }) => {
    await drawSquare(page);
    for (const step of ['Make 3D', 'Shape', 'Shape by touch']) {
        await button(page, step).click();
    }
    const model = page.getByLabel('Touch model');
    await model.focus();
    await model.press('ArrowRight');
    await model.press('ArrowUp');
    await expect(button(page, 'Keep edit')).toBeEnabled({ timeout: 2500 });
    await page.keyboard.press('Escape');
    await expect(button(page, 'Undo')).toBeDisabled();
});
