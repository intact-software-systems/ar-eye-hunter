import { expect, test } from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

test('bend one multicoloured dragon wing without moving its twin or the body', async ({ page, hasTouch }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'Colour #ab74ce').click();
    await button(page, 'Rectangle').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - 9.5 * cell, y - 9.5 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 9.5 * cell, y + 9.5 * cell);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
    await button(page, 'Make it magical').click();
    await button(page, 'Dragon').click();
    await button(page, 'Keep idea').click();
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await button(page, 'Drawing options').click();
    await button(page, 'Select area').click();
    await expect(button(page, 'Part')).toBeVisible();
    await button(page, 'Part').click();
    const preview = page.getByLabel('Selection preview');
    const apply = button(page, 'Apply selection');
    await button(page, 'Erase').click();
    await expect.soft(apply).toBeDisabled({ timeout: 1000 });
    await button(page, 'Move').click();
    await button(page, 'Select all ink').click();
    await preview.click();
    await button(page, 'Erase').click();
    await expect.soft(apply).toBeDisabled({ timeout: 1000 });
    await button(page, 'Move').click();
    const bounds = (await preview.boundingBox())!;
    const point = { position: { x: bounds.width * 15.5 / 64, y: bounds.height * 32.5 / 64 } };
    if (hasTouch) {
        await preview.tap(point);
    }
    else {
        await preview.click(point);
    }
    const bend = page.getByRole('slider', { name: /Bend/ });
    const height = page.getByLabel('Height in pixels');
    const full = await height.inputValue();
    await height.fill('2');
    await expect.soft(bend).toBeEnabled({ timeout: 1000 });
    await height.fill(full);
    for (let i = 0; i < 3; i++) {
        await bend.press('ArrowRight');
    }
    const viewport = page.viewportSize()!;
    for (const size of [viewport, { width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'bend-wing-' + size.width);
        const arrow = (await button(page, 'Left one pixel').boundingBox())!;
        const hint = (await page.getByRole('status').filter({ hasText: /Dragon/ }).boundingBox())!;
        expect.soft(hint.y).toBeGreaterThanOrEqual(arrow.y + arrow.height);
        const all = button(page, 'Select all ink');
        expect.soft(await all.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        for (const control of [preview, bend, button(page, 'Apply selection')]) {
            await expect(control).toBeInViewport({ ratio: .99, timeout: 1500 });
        }
    }
    await page.setViewportSize(viewport);
    await button(page, 'Apply selection').click();
    await picture(page, 'bent-dragon');
    const bent = (await worldFile(page)).world.sketch;
    expect(bent.layers?.[0]).toEqual(original.layers?.[0]);
    const otherParts = (_ink: number, index: number) => index % 64 >= 22 || index < 22 * 64 || index >= 42 * 64;
    expect(bent.grid.filter(otherParts)).toEqual(original.grid.filter(otherParts));
    const wing = original.layers![1].grid;
    const inks = new Set(wing.filter((ink, i) => ink && !otherParts(ink, i)));
    expect(inks.size).toBeGreaterThan(1);
    for (const ink of inks) {
        const before = wing.map((value) => value === ink);
        const after = bent.layers![1].grid.map((value) => value === ink);
        expect(after.filter(Boolean)).toHaveLength(before.filter(Boolean).length);
    }
    const movedInks = new Set(wing.filter((ink, i) => ink && ink !== bent.layers![1].grid[i]));
    expect(movedInks.size).toBeGreaterThan(1);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch).toEqual(original);
});
