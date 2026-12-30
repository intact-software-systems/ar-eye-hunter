import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { butterfly } from '../../../packages/tests/fjordfall/drawing/butterfly.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

async function drawButterfly(page: Page) {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const colours = { 5: '#ab74ce', 14: '#202737', 2: '#ffad3c' };
    for (const { ink, tool, points } of butterfly) {
        await button(page, 'Colour ' + colours[ink]).click();
        await button(page, tool).click();
        for (const [index, [x, y]] of points.entries()) {
            await page.mouse.move(
                box.x + box.width / 2 + (x - 31.5) * cell,
                box.y + box.height / 2 + (y - 31.5) * cell
            );
            if (index === 0) {
                await page.mouse.down();
            }
        }
        await page.mouse.up();
    }
}

async function photograph(page: Page, label: string) {
    for (const angle of ['Front', 'Side', 'Top', '3D']) {
        await button(page, 'Camera').click();
        await button(page, angle).click();
        await button(page, 'Done').click();
        await picture(page, label + '-' + angle);
    }
}

test('give a butterfly independent wings and antennae', async ({ page, hasTouch }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#studio');
    await drawButterfly(page);
    await picture(page, 'source');
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Edit outline', 'Round depth']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('complementary', { name: 'Shape preview' })).not.toContainText(/close the outline/i);
    await photograph(page, 'before');
    await button(page, 'Shape a region').click();
    const map = page.getByLabel('Region blocks');
    await button(page, 'Add').press('Enter');
    await map.press('Enter');
    await map.press('ArrowRight');
    await map.press('ArrowDown');
    await map.press('Enter');
    await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
    await map.press('Escape');
    await expect(button(page, 'Shape a region')).toBeFocused();
    await page.keyboard.press('Enter');
    await map.scrollIntoViewIfNeeded();
    const box = (await map.boundingBox())!;
    // The butterfly spans x 5–58, y 7–51, with a one-cell selection margin.
    const cell = Math.min(box.width / 56, box.height / 47);
    function point(x: number, y: number) {
        return { x: box.width / 2 + (x - 31.5) * cell, y: box.height / 2 + (y - 29) * cell };
    }
    async function choose(x: number, y: number) {
        const position = point(x, y);
        if (hasTouch) {
            await map.tap({ position });
        }
        else {
            await map.click({ position });
        }
    }

    await choose(16, 22);
    for (const effect of ['Spray', 'Light rays', 'Paper only']) {
        await button(page, effect).click({ timeout: 3000 });
        await expect(button(page, effect)).toHaveAttribute('aria-pressed', 'true');
        await picture(page, effect);
    }
    await button(page, 'Reset').click();
    await expect(button(page, 'Paper only')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Thin').click();
    await expect(button(page, 'Thin')).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'one-wing');
    await button(page, 'Undo choice').press('Enter');
    await expect(button(page, 'Thin')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Thin').click();
    await choose(31, 30);
    await button(page, 'Puff').click();

    await button(page, 'Clear selection').click();
    await button(page, 'Add').click();
    await map.scrollIntoViewIfNeeded();
    const visible = (await map.boundingBox())!;
    for (
        const [start, end] of [
            [point(22, 7), point(41, 12)],
            [point(28, 13), point(30, 16)],
            [point(33, 13), point(35, 16)]
        ]
    ) {
        await page.mouse.move(visible.x + start.x, visible.y + start.y);
        await page.mouse.down();
        await page.mouse.move(visible.x + end.x, visible.y + end.y, { steps: 4 });
        await page.mouse.up();
    }
    await button(page, 'Tube').click();
    await picture(page, 'antennae');

    await button(page, 'Clear selection').click();
    await choose(46, 22);
    await choose(47, 23);
    await choose(48, 22);
    await button(page, 'Remove').click();
    await choose(47, 23);
    await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
    await button(page, 'Thin').click();
    await button(page, 'Clear selection').click();
    await button(page, 'Add').click();
    await choose(47, 23);
    const sharp = button(page, 'Sharp');
    await expect(sharp).toBeVisible({ timeout: 2000 });
    await sharp.click();
    await expect(sharp).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Undo choice').click();
    await expect(sharp).toHaveAttribute('aria-pressed', 'false');
    await sharp.click();
    await button(page, 'Back').click();
    await photograph(page, 'after');

    for (const name of ['Use shape', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Saved')).toBeVisible();
    const placed = (await worldFile(page)).world.objects[0].sketch;
    function column(x: number, y: number) {
        const pixel = y * 64 + x;
        return Array.from({ length: placed.depth }, (_, z) => placed.overrides[z * 4096 + pixel] ?? placed.grid[pixel])
            .filter(Boolean);
    }
    for (const [pixel, ink] of placed.grid.entries()) {
        const x = pixel % 64, y = Math.floor(pixel / 64);
        if (ink === 5 && x < 32) {
            expect(column(x, y)).toEqual([5, 5]);
        }
        if (ink === 14) {
            expect(column(x, y)).toEqual([14, 14, 14, 14]);
        }
    }
    expect(column(47, 40).length).toBeGreaterThan(2);
    expect(column(31, 30).length).toBeGreaterThan(2);
    expect(column(23, 7)).toContain(14);
    expect(column(40, 7)).toContain(14);
    expect(column(46, 22)).toEqual([5, 5]);
    expect(column(48, 22)).toEqual([5, 5]);
    expect(column(47, 23)).toEqual(Array(placed.depth).fill(5));
    await page.reload();
    expect((await worldFile(page)).world.objects[0].sketch).toEqual(placed);
});

test('undoing a fill clears the selection within that opening', async ({ page, hasTouch }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    await button(page, 'Ellipse').click();
    const box = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const cell = Math.min(box.width, box.height) / 64;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x - 12 * cell, y - 12 * cell);
    await page.mouse.down();
    await page.mouse.move(x + 12 * cell, y + 12 * cell);
    await page.mouse.up();
    for (const name of ['Make 3D', 'Keep open', 'Fill', 'Shape a region']) {
        await button(page, name).click();
    }
    const map = page.getByLabel('Region blocks');
    if (hasTouch) {
        await map.tap();
    }
    else {
        await map.click();
    }
    await expect(button(page, 'Thin')).toBeEnabled();
    await picture(page, 'filled');
    await button(page, 'Undo choice').click();
    await picture(page, 'undo');
    await expect(page.getByText('0 selected', { exact: true })).toBeVisible();
    await expect(button(page, 'Clear selection')).toBeDisabled();
    await button(page, 'Undo choice').click();
    await expect(page.getByText('0 selected', { exact: true })).toBeVisible();
    await expect(button(page, 'Thin')).toBeDisabled();
});

test('a drawing needs at least one stroke to keep in 3D', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await page.getByLabel('Drawing canvas').click();
    for (const name of ['Make 3D', 'Shape', 'Edit details', 'Edit outline', 'Shape a region']) {
        await button(page, name).click({ timeout: 4000 });
    }
    await page.getByLabel('Region blocks').click();
    await expect(button(page, 'Paper only')).toBeDisabled({ timeout: 1500 });
    await expect(page.getByText('Keep some ink in 3D. Select a smaller area.')).toBeVisible();
    await expect(button(page, 'Spray')).toBeEnabled();
});
