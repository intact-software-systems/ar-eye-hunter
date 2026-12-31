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

async function drawCar(page: Page) {
    await button(page, 'Draw mine').click();
    await button(page, 'More tools').click();
    const rect = (await page.getByLabel('Drawing canvas').boundingBox())!;
    const unit = Math.min(rect.width, rect.height) / 64;
    const x = rect.x + rect.width / 2 - 31.5 * unit, y = rect.y + rect.height / 2 - 31.5 * unit;
    async function panel([left, top]: number[], [right, bottom]: number[]) {
        await button(page, 'Rectangle').click();
        await page.mouse.move(x + left * unit, y + top * unit);
        await page.mouse.down();
        await page.mouse.move(x + right * unit, y + bottom * unit);
        await page.mouse.up();
        await button(page, 'Fill').click();
        await page.mouse.click(x + (left + 1) * unit, y + (top + 1) * unit);
    }
    await panel([12, 30], [51, 39]);
    await button(page, 'Colour #cc4144').click();
    await panel([21, 22], [42, 29]);
    await button(page, 'Colour #398776').click();
    await panel([17, 40], [22, 43]);
    await panel([41, 40], [46, 43]);
    await button(page, 'Make 3D').click();
}

async function views(page: Page, stage: string) {
    for (const side of ['Back', 'Left']) {
        await button(page, 'Camera').click();
        await page.getByLabel('Choose angle').selectOption(side);
        await button(page, 'Done').click();
        await picture(page, stage + (side === 'Back' ? '-drawing' : '-nose'));
    }
}

test('taper the nose of a car without losing side paint or the wheel gap', async ({ page, context, hasTouch }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
    await context.setOffline(true);
    await button(page, 'Settings').click();
    await page.getByLabel('Interface theme').selectOption('High contrast');
    await button(page, 'Close').click();
    await button(page, 'Start drawing').click();
    await drawCar(page);
    const source = (await worldFile(page)).world.sketch;
    await button(page, 'Close').click();
    await views(page, 'before');
    await button(page, 'Shape').click();
    await button(page, 'Edit details').click();
    await picture(page, 'shape');
    const open = button(page, 'Draw another view');
    await open.scrollIntoViewIfNeeded();
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Draw another view' });
    const guide = dialog.getByLabel('Front blocks');
    const side = dialog.getByLabel('Original side');
    const preview = dialog.getByLabel('Combined preview');
    const apply = button(page, 'Apply');
    const issue = dialog.getByRole('alert');
    await expect(guide).toBeInViewport({ ratio: .995 });
    await expect(apply).toBeDisabled();
    await picture(page, 'front');
    const original = await side.screenshot();
    await guide.press('Space');
    for (let i = 0; i < 5; i++) {
        await guide.press('ArrowRight');
    }
    await guide.press('Enter');
    await expect(issue).toContainText(/side/i);
    await expect(apply).toBeDisabled();
    await picture(page, 'lost-row');
    expect(original.equals(await side.screenshot())).toBe(false);
    await button(page, 'Undo stroke').click();
    await expect(issue).toHaveCount(0);
    expect(original.equals(await side.screenshot())).toBe(true);
    await button(page, 'Clear').click();
    await expect(apply).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Draw', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await picture(page, 'clear');
    async function mark(column: number, row: number) {
        // A one-cell border surrounds the 6 × 22 guide, plus one cell of canvas padding.
        const box = (await guide.boundingBox())!;
        const step = Math.min(box.width / 10, box.height / 26);
        const position = { x: box.width / 2 + (column - 3.5) * step, y: box.height / 2 + (row - 11.5) * step };
        if (hasTouch) {
            await guide.tap({ position });
        }
        else {
            await guide.click({ position });
        }
    }
    await mark(0, 10);
    await expect(issue).toContainText(/outside/i);
    await expect(apply).toBeDisabled();
    await picture(page, 'outside');
    await button(page, 'Restore').click();
    await button(page, 'Roof').click();
    await expect(apply).toBeEnabled();
    // The same column seen from opposite ends removes the two middle layers between the tyres.
    for (let row = 19; row <= 22; row++) {
        await mark(3, row);
    }
    await button(page, 'Left end').click();
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(guide).toBeInViewport({ ratio: .995 });
    await expect(apply).toBeInViewport({ ratio: 1 });
    for (let row = 19; row <= 22; row++) {
        await mark(3, row);
    }
    await picture(page, 'landscape');
    const left = await preview.screenshot();
    await button(page, 'Turn view').click();
    await expect.poll(async () => left.equals(await preview.screenshot())).toBe(false);
    await picture(page, 'turned');
    await apply.press('Enter');
    await page.setViewportSize({ width: 320, height: 568 });
    await button(page, 'Undo').click();
    await expect(button(page, 'Undo')).toBeDisabled();
    await page.getByText('Advanced', { exact: true }).click();
    await expect(page.getByText(/3744 blocks/)).toBeVisible();
    await button(page, 'Redo').click();
    await button(page, 'Hide tools').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    await views(page, 'after');
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { grid, depth, overrides } = (await worldFile(page)).world.objects[0].sketch;
    expect(depth).toBe(6);
    expect(grid).toEqual(source.grid);
    expect(grid.filter(Boolean)).toHaveLength(624);
    const projection = grid.map((ink, i) => {
        const layers = Array.from({ length: depth }, (_, z) => overrides[z * 4096 + i] ?? ink);
        return layers.reverse().find(Boolean) ?? 0;
    });
    expect(projection).toEqual(grid);
    expect(projection[22 * 64 + 22]).toBe(4);
    expect(projection[35 * 64 + 22]).toBe(3);
    expect(projection[42 * 64 + 22]).toBe(9);
    expect(projection[42 * 64 + 32]).toBe(0);
    function column(x: number, y: number) {
        const pixel = y * 64 + x;
        return Array.from({ length: depth }, (_, z) => overrides[z * 4096 + pixel] ?? grid[pixel]);
    }
    expect(column(32, 22)).toEqual([0, 0, 4, 4, 0, 0]);
    expect(column(32, 29)).toEqual([0, 4, 4, 4, 4, 0]);
    expect(column(32, 35)).toEqual([3, 3, 3, 3, 3, 3]);
    for (let row = 40; row <= 43; row++) {
        for (const axle of [17, 41]) {
            for (let x = axle; x < axle + 6; x++) {
                expect(column(x, row)).toEqual([9, 9, 0, 0, 9, 9]);
            }
        }
    }
});

test('preview a pointed bow from above without cutting through the side', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await drawCar(page);
    for (
        const label of [
            'Shape',
            'Edit details',
            'Draw another view',
            'Top',
            'Taper right',
            'Taper left',
            'Undo stroke',
            'Taper left',
            'Apply'
        ]
    ) {
        await button(page, label).click({ timeout: 3000 });
    }
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    const { overrides, depth } = world.objects[0].sketch;
    const edge = 30 * 64 + 12;
    expect(overrides[edge]).toBe(0);
    expect(overrides[edge + Math.floor(depth / 2) * 4096]).toBeUndefined();
    expect(overrides[edge + 39]).toBe(0);
});
