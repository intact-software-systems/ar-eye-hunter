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

test('short landscape screens keep the starters below usable paper', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const paper = page.getByLabel('Drawing canvas');
    await expect(paper).toBeVisible();
    await expect(page.getByRole('button', { name: /trout/i })).toHaveCount(0, { timeout: 1000 });
    await expect(button(page, 'Draw mine')).toHaveText('Draw mine');
    await expect(button(page, 'Draw mine')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)', { timeout: 1000 });
    for (const [width, minimum] of [[568, 164], [480, 116]] as const) {
        await page.setViewportSize({ width, height: 320 });
        await expect(page.getByText('Draw here. It moves as one.')).toBeInViewport();
        await picture(page, 'landscape-paper-' + width);
        const bounds = (await paper.boundingBox())!;
        expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(minimum);
        for (const name of ['Draw mine', 'Ideas']) {
            const starter = button(page, name);
            await expect(starter).toBeInViewport({ ratio: 1 });
            expect((await starter.boundingBox())!.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
        }
    }
    await mark(page, 63, 63);
    await expect(button(page, 'Undo')).toBeEnabled();
});

async function mark(page: Page, column: number, row: number) {
    const canvas = page.getByLabel('Drawing canvas');
    const bounds = (await canvas.boundingBox())!;
    const cell = Math.min(bounds.width, bounds.height) / 64;
    const x = bounds.x + bounds.width / 2 + (column - 31.5) * cell;
    const y = bounds.y + bounds.height / 2 + (row - 31.5) * cell;
    if (test.info().project.use.hasTouch) {
        await page.touchscreen.tap(x, y);
    }
    else {
        await page.mouse.click(x, y);
    }
}

test('a first mark needs no setup and comes back with the corner dot offline', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    const pencil = button(page, 'Pencil');
    await expect(pencil).toHaveAttribute('aria-pressed', 'true');
    await expect(pencil).toBeInViewport();
    const paint = button(page, 'Colour #f56726');
    await expect(paint).toHaveAttribute('aria-pressed', 'true');
    await expect(paint).toBeInViewport();
    await picture(page, 'first-paper');
    await expect(page.getByText('Draw one thing here')).toBeInViewport({ timeout: 1400 });
    await expect(page.getByText('It all moves together.')).toBeInViewport();
    await expect(page.getByText('Place it, then draw again.')).toBeInViewport();

    await mark(page, 32, 36);
    await expect(page.getByText('Draw one thing here')).toHaveCount(0);
    await button(page, 'More tools').click();
    const clear = (await button(page, 'Clear').boundingBox())!;
    const wake = (await button(page, 'Move & play').boundingBox())!;
    expect(Math.hypot(clear.x - wake.x, clear.y - wake.y)).toBeGreaterThan(85);
    const undo = button(page, 'Undo');
    await expect(undo).toBeEnabled({ timeout: 3000 });
    await mark(page, 0, 0);
    await undo.click();
    await expect(button(page, 'Saved')).toBeVisible();
    const first = (await worldFile(page)).world.sketch;
    expect(first.grid.filter(Boolean)).toHaveLength(1);
    expect(first.palette[first.grid[36 * 64 + 32] - 1].colour).toBe('#f56726');
    await button(page, 'Close').click();
    await button(page, 'Redo').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await button(page, 'Home').click();
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
    });
    await page.context().setOffline(true);
    await page.reload();
    await button(page, 'Continue').click();
    await expect(pencil).toHaveAttribute('aria-pressed', 'true');
    const expected = [...first.grid];
    expected[0] = first.grid[36 * 64 + 32];
    expect((await worldFile(page)).world.sketch.grid).toEqual(expected);
});

test('folding tools keeps full landscape paper and frees portrait space without changing the brush', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.goto('/#studio');
    await button(page, 'Draw mine').click();
    await expect(page.getByLabel('Drawing canvas')).toBeFocused({ timeout: 1000 });
    await button(page, 'More tools').click();
    await button(page, 'Brush').click();
    const board = page.getByLabel('Drawing canvas');
    const size = async () => {
        const box = (await board.boundingBox())!;
        return Math.min(box.height, box.width);
    };
    const landscape = await size();
    expect(landscape).toBeGreaterThanOrEqual(276);
    await button(page, 'Hide drawing tools').click({ timeout: 1800 });
    await expect(button(page, 'Rectangle')).toBeHidden();
    expect(await size()).toBeCloseTo(landscape, 0);
    await mark(page, 63, 63);
    await expect(button(page, 'Undo')).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 480 });
    const folded = await size();
    await button(page, 'More tools').click();
    await expect(button(page, 'Rectangle')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Brush')).toHaveAttribute('aria-pressed', 'true');
    expect(folded).toBeGreaterThan(await size() + 30);
    await page.setViewportSize({ width: 480, height: 320 });
    expect(await size()).toBeCloseTo(landscape, 0);
});
