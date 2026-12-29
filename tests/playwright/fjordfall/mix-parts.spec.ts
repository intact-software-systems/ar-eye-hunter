import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('mix antlers, wings and boots around a box and undo all three together', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #65c7ec').click();
    await button(page, 'Rectangle').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 8 * cell, y - 6 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 8 * cell, y + 6 * cell);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();

    const top = page.getByRole('combobox', { name: 'Top', exact: true });
    const sides = page.getByRole('combobox', { name: 'Sides', exact: true });
    const feet = page.getByRole('combobox', { name: 'Feet', exact: true });
    for (const action of ['Cancel', 'Keep idea']) {
        await button(page, 'Make it magical').click();
        await button(page, 'Dragon').click();
        await expect(button(page, 'Mix parts')).toBeInViewport({ ratio: .99 });
        await button(page, 'Mix parts').click();
        await top.selectOption({ label: 'Coral antlers' });
        await sides.selectOption({ label: 'Bat wings' });
        await feet.selectOption({ label: 'Rain boots' });
        if (action === 'Keep idea') {
            const viewport = page.viewportSize()!;
            for (const size of [viewport, { width: 568, height: 320 }, { width: 320, height: 568 }]) {
                await page.setViewportSize(size);
                await picture(page, 'mixed-parts-' + size.width);
                for (const control of [top, sides, feet, button(page, action)]) {
                    await expect(control).toBeInViewport({ ratio: .99 });
                }
            }
            await page.setViewportSize(viewport);
        }
        await button(page, action).click();
        if (action === 'Cancel') {
            expect((await worldFile(page)).world.sketch).toEqual(original);
            await button(page, 'Close').click();
        }
    }
    await picture(page, 'mixed-box');
    const mixed = (await worldFile(page)).world.sketch;
    const creature = mixed.layers![1];
    expect(creature.name).toBe('My creature');
    const colours = creature.grid.map((ink) => mixed.palette[ink - 1]?.colour);
    expect(colours.slice(0, 26 * 64), 'coral antlers').toContain('#cc4144');
    expect(colours.filter((_, i) => i % 64 < 24), 'left violet wing').toContain('#ab74ce');
    expect(colours.filter((_, i) => i % 64 > 40), 'right violet wing').toContain('#ab74ce');
    expect(colours.slice(39 * 64), 'yellow rain boots').toContain('#ffad3c');
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch).toEqual(original);
});

test('add arms to a tall line that has no room for a complete idea', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Line').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 + cell / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y - 31.5 * cell);
    await page.mouse.down();
    await page.mouse.move(x, y + 31.5 * cell);
    await page.mouse.up();
    await button(page, 'Make it magical').click();
    const keep = button(page, 'Keep idea');
    await expect(keep).toBeDisabled();
    await expect(button(page, 'Mix parts')).toBeVisible();
    await button(page, 'Mix parts').click();
    await expect(keep).toBeDisabled();
    await page.getByRole('combobox', { name: 'Sides' }).selectOption({ label: 'Robot arms' });
    await picture(page, 'tall-robot');
    await keep.click();
    const { world } = await worldFile(page);
    const arms = world.sketch.layers![1];
    expect(arms.grid.some((ink, i) => ink && i % 64 < 32)).toBe(true);
    expect(arms.grid.some((ink, i) => ink && i % 64 > 32)).toBe(true);
});

test('drag a joint on the trout, nudge it with keys and keep the original layer intact', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'More tools').click();
    const paper = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await button(page, 'Make it magical').click();
    const joint = page.getByRole('slider', { name: 'Top joint' });
    await expect(joint).toBeVisible({ timeout: 1500 });
    await picture(page, 'joints');
    const { x, y, width, height } = (await joint.boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 - 32, y + height / 2, { steps: 5 });
    await page.mouse.up();
    const position = Number(await joint.getAttribute('aria-valuenow'));
    expect(position).toBeLessThan(31);
    await joint.press('ArrowRight');
    await expect(joint).toHaveAttribute('aria-valuenow', String(position + 1));
    await button(page, 'Mix parts').click();
    await page.getByLabel('Feet', { exact: true }).selectOption('Rain boots');
    await expect(joint).toHaveAttribute('aria-valuenow', String(position + 1));
    await picture(page, 'adjusted');
    await button(page, 'Keep idea').click();
    const { world } = await worldFile(page);
    expect(world.sketch.layers![0].grid).toEqual(paper.grid);
    expect(world.sketch.layers![1].grid[23 * 64 + position + 1]).toBeTruthy();
});

test('keyboard joints jump across blank columns to the next painted island', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    const paper = page.getByLabel('Drawing canvas');
    const box = (await paper.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    for (const x of [24, 39]) {
        await paper.click({ position: { x: box.width / 2 + (x - 31.5) * cell, y: box.height / 2 + cell / 2 } });
    }
    await button(page, 'More tools').click();
    await button(page, 'Make it magical').click();
    const joint = page.getByRole('slider', { name: 'Top joint' });
    await expect(joint).toHaveAttribute('aria-valuenow', '24');
    await joint.press('ArrowRight');
    await expect(joint).toHaveAttribute('aria-valuenow', '39', { timeout: 1500 });
    await joint.press('ArrowLeft');
    await expect(joint).toHaveAttribute('aria-valuenow', '24');
});
