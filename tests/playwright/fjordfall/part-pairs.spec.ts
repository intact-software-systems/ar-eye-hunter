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

test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
});

async function fill(page: Page, [left, top]: number[], [right, bottom]: number[]) {
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const step = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2 - 31.5 * step, y = box.y + box.height / 2 - 31.5 * step;
    await button(page, 'Rectangle').click();
    await page.mouse.move(x + left * step, y + top * step);
    await page.mouse.down();
    await page.mouse.move(x + right * step, y + bottom * step);
    await page.mouse.up();
    await button(page, 'Fill').click();
    await page.mouse.click(x + (left + 1) * step, y + (top + 1) * step);
}

async function find(page: Page) {
    await button(page, 'Make 3D').click();
    await button(page, 'Parts').click();
    await picture(page, 'before');
    await button(page, 'Painted side').click({ trial: true, position: { x: 20, y: 6 } });
    await button(page, 'Find pairs').press('Enter');
    return page.getByRole('dialog', { name: 'Find pairs' });
}

test('correct a wheel pair then animate one shifted wheel offline', async ({ page, hasTouch }) => {
    await fill(page, [12, 24], [51, 35]);
    await button(page, 'Colour #5d83da').click();
    await fill(page, [16, 36], [21, 41]);
    await fill(page, [42, 36], [47, 41]);
    const dialog = await find(page);
    const preview = dialog.getByLabel('Pair preview');
    const name = dialog.getByLabel('Part name');
    const part = page.getByRole('combobox', { name: 'Edit part', exact: true });
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(preview).toBeInViewport({ ratio: 1 });
    await expect(name).toHaveValue('Left wheel');
    await picture(page, 'wheels');
    await button(page, 'Join').press('Enter');
    await expect(name).toHaveValue('Wheels');
    const focus = page.getByTitle('Focus (F)');
    const before = await focus.boundingBox();
    await button(page, 'Apply').click();
    await expect(page.getByLabel('Part name')).toHaveValue('Wheels');
    await expect(part.locator('option')).toHaveText(['New part', 'Wheels']);
    await picture(page, 'history');
    expect(await focus.boundingBox()).toEqual(before);
    await button(page, 'Undo').click();
    await expect(part).toHaveValue('');
    await expect(part.locator('option')).toHaveText(['New part']);
    await expect(button(page, 'Undo')).toBeDisabled();
    await button(page, 'Redo').click({ trial: true });
    await button(page, 'Find pairs').click();
    await button(page, 'Join').click();
    await button(page, 'Split').click();
    await expect(name).toHaveValue('Left wheel');
    const original = await preview.screenshot();
    await button(page, 'Nudge up').click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    expect((await preview.screenshot()).equals(original)).toBe(true);
    const right = button(page, 'Nudge right');
    if (hasTouch) {
        await right.tap();
    }
    else {
        await right.press('Enter');
    }
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect.poll(async () => original.equals(await preview.screenshot())).toBe(false);
    await name.fill('Drive wheel');
    await picture(page, 'shifted');
    await button(page, 'Apply').click();
    await expect(page.getByLabel('Part name')).toHaveValue('Drive wheel');
    await button(page, 'Spin').click();
    const stage = page.getByLabel('Creation workshop', { exact: true });
    const rest = await stage.screenshot();
    await button(page, 'Preview clip').click();
    await expect.poll(async () => rest.equals(await stage.screenshot())).toBe(false);
    await picture(page, 'spinning');
    await button(page, 'Stop preview').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.parts).toHaveLength(2);
    const [left, other] = item.parts!;
    expect(left).toMatchObject({ name: 'Drive wheel', axis: 'z', clip: { name: 'Spin' } });
    expect(left.clip?.keys.at(-1)?.rotation).toEqual([0, 0, 360]);
    expect([19, 20]).toContain(left.pivot % 64);
    expect([38, 39]).toContain(Math.floor(left.pivot / 64) % 64);
    expect([2, 3]).toContain(Math.floor(left.pivot / 4096));
    expect(left).not.toHaveProperty('pose');
    expect(other.name).toBe('Right wheel');
    expect(other.axis).toBe('z');
    expect(other.clip).toBeUndefined();
    expect(left.blocks).toContain(left.pivot);
    const expected: number[] = [];
    for (let z = 0; z < 6; z++) {
        for (let y = 36; y < 42; y++) {
            const row = z * 4096 + y * 64;
            expect(item.sketch.overrides[row + 16]).toBe(0);
            expect(item.sketch.overrides[row + 22]).toBe(6);
            for (let x = 17; x <= 22; x++) {
                expected.push(row + x);
            }
        }
    }
    expect([...left.blocks].sort((a, b) => a - b)).toEqual(expected);
    expect([...other.blocks].sort((a, b) => a - b)).toEqual(expected.map((block) => block + 25));
    expect(item.sketch.grid[36 * 64 + 16]).toBe(6);
    expect(item.sketch.grid[36 * 64 + 22]).toBe(0);
});

test('leave out one ear from a single colour drawing', async ({ page }) => {
    await fill(page, [14, 24], [49, 46]);
    await fill(page, [17, 16], [23, 23]);
    await fill(page, [40, 17], [46, 23]);
    const dialog = await find(page);
    await button(page, 'B: Right ear').click();
    await button(page, 'Leave out').click();
    await button(page, 'Cancel').click();
    const undo = page.getByLabel('Undo', { exact: true });
    await expect(undo).toBeDisabled();
    await expect(undo).toBeHidden();
    await button(page, 'Find pairs').click();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByLabel('Pair preview')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Apply')).toBeInViewport({ ratio: 1 });
    await button(page, 'B: Right ear').press('Enter');
    await button(page, 'Leave out').press('Enter');
    await picture(page, 'ear');
    await button(page, 'Apply').press('Enter');
    await expect(page.getByLabel('Part name')).toHaveValue('Left ear');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const item = (await worldFile(page)).world.objects[0];
    expect(item.parts).toHaveLength(1);
    const ear = item.parts![0];
    expect(ear.blocks).toHaveLength(7 * 8 * 6);
    for (const block of ear.blocks) {
        const x = block % 64, y = Math.floor(block / 64) % 64;
        expect(x >= 17 && x <= 23 && y >= 16 && y <= 23).toBe(true);
    }
    expect(item.sketch.overrides).toEqual({});
    expect(item.sketch.grid[17 * 64 + 40]).toBe(3);
});

test('no pair points the way back to the column brush', async ({ page }) => {
    await fill(page, [15, 12], [36, 44]);
    const dialog = await find(page);
    await expect(dialog).toContainText('No matching parts found');
    await button(page, 'Cancel').click();
    const brush = button(page, 'Brush');
    await picture(page, 'manual');
    await expect(brush).toBeFocused({ timeout: 1600 });
    await expect(brush).toBeInViewport({ ratio: 1 });
    const column = page.getByRole('img', { name: 'A column from front to back' });
    await expect(column).toBeInViewport();
    const icon = (await column.boundingBox())!;
    const front = (await column.locator('rect').last().boundingBox())!;
    expect(front.y + front.height).toBeLessThanOrEqual(icon.y + icon.height);
});
