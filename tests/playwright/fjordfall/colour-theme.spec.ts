import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawDragon(page: Page) {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #ab74ce').click();
    await button(page, 'Ellipse').click();
    const canvas = page.getByLabel('Drawing canvas');
    const box = (await canvas.boundingBox())!;
    const radius = Math.min(box.width, box.height) * 9.5 / 64;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x - radius, y - radius);
    await page.mouse.down();
    await page.mouse.move(x + radius, y + radius);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await canvas.click();
    for (const name of ['Make it magical', 'Dragon', 'Keep idea']) {
        await button(page, name).click();
    }
}

test('give one dragon wing a sunset palette and undo the whole recolouring', async ({ page, hasTouch }) => {
    await drawDragon(page);
    const original = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();

    await button(page, 'Make it magical').click();
    const palettes = button(page, 'Palettes');
    await expect(palettes).toBeInViewport({ ratio: .99 });
    await palettes.click();
    await expect(button(page, 'Whole drawing')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Layer').click();
    await button(page, 'Candy').click();
    await button(page, 'Cancel').click();
    await palettes.click();
    await button(page, 'Part').click();
    await button(page, 'Sunset').click();
    const preview = page.getByLabel('Palette preview');
    const bounds = (await preview.boundingBox())!;
    const span = Math.min(bounds.width, bounds.height);
    const wing = { position: { x: bounds.width / 2 - span * .33, y: bounds.height / 2 + span * .08 } };
    if (hasTouch) {
        await preview.tap(wing);
    }
    else {
        await preview.click(wing);
    }
    const keep = button(page, 'Keep colours');
    await expect(keep).toBeEnabled();
    await picture(page, 'sunset-wing');
    for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        await picture(page, 'sunset-wing-' + size.width);
        for (const control of [preview, button(page, 'Sunset'), keep]) {
            await expect(control).toBeInViewport({ ratio: .99, timeout: 1500 });
        }
    }
    await keep.click();
    const updated = (await worldFile(page)).world.sketch;
    expect(updated.layers![0]).toEqual(original.layers![0]);
    const changed = updated.grid.flatMap((ink, index) => ink !== original.grid[index] ? [index] : []);
    const sunset = changed.map((index) => updated.palette[updated.grid[index] - 1].colour);
    expect(new Set(sunset)).toEqual(new Set(['#cc4144', '#f56726', '#ffad3c']));
    expect(changed.every((index) => index % 64 < 22 && index >= 22 * 64 && index < 42 * 64)).toBe(true);
    await button(page, 'Close').click();
    await button(page, 'Undo').click();
    expect((await worldFile(page)).world.sketch).toEqual(original);
});

test('see a covered mark while colouring its layer or part and leave its cover alone', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Colour #ab74ce').click();
    const canvas = page.getByLabel('Drawing canvas');
    await canvas.click();
    for (const name of ['Layers', 'Add layer', 'Done', 'Colour #ffad3c']) {
        await button(page, name).click();
    }
    await canvas.click();
    const box = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: box.width / 2 - 24, y: box.height / 2 } });
    await button(page, 'Layers').click();
    await page.getByRole('button', { name: /^Layer 1/ }).click();
    for (const name of ['Done', 'Make it magical', 'Palettes', 'Layer']) {
        await button(page, name).click();
    }
    const preview = page.getByLabel('Palette preview');
    const aurora = await preview.screenshot();
    await button(page, 'Sunset').click();
    const orange = await preview.screenshot();
    expect(orange.equals(aurora)).toBe(false);
    await button(page, 'Whole drawing').click();
    await button(page, 'Part').click();
    await expect(page.getByRole('status').filter({ hasText: 'Showing only Layer 1.' })).toBeVisible();
    await preview.click();
    await expect(button(page, 'Keep colours')).toBeEnabled();
    await picture(page, 'covered-mark');
    await button(page, 'Keep colours').click();
    const [mark, cover] = (await worldFile(page)).world.sketch.layers!;
    expect(mark.grid.filter(Boolean)).toEqual([3]);
    expect(cover.grid.filter(Boolean)).toEqual([2, 2]);
});
