import {
    expect,
    test,
    type Locator
} from '@playwright/test';
import sharp from 'sharp';

import { readyBeforeKeyboardMove, startOrientedGame } from './start-oriented-game.ts';

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
/** White plays f8, after which Black has to pass. */
const forcedPassOpening = ['e6', 'f6', 'c4', 'e7', 'e8', 'd8', 'g6', 'f8'];
test.use({ hasTouch: true, viewport: portrait });

for (const rendering of ['canvas', 'flat'] as const) {
    test(`Onyx completes a mill before returning the Morris board (${rendering})`, async ({ page }) => {
        const rotate = await startOrientedGame(page, 'Nine Men’s Morris', rendering);
        const board = page.getByRole('group', { name: /Morris board/ });
        const ready = page.getByRole('button', { name: /Ready/ });
        await point(board, 'b2').tap();
        await expect(point(board, 'g1')).toBeDisabled();
        await expectLocation(board, 'b2', [2 / 8, 6 / 8]);
        await ready.tap();
        await expectLocation(board, 'b2', [6 / 8, 2 / 8]);
        await expect(board.locator('svg text').filter({ hasText: /^g$/ })).toHaveAttribute('x', '1');
        await expect(board.locator('svg text').filter({ hasText: /^1$/ })).toHaveAttribute('y', '1');
        await rotate.uncheck();
        await expectLocation(board, 'b2', [2 / 8, 6 / 8]);
        await rotate.check();
        for (const move of ['d7', 'a7', 'd5', 'a1']) {
            await point(board, move).tap();
            await ready.tap();
        }
        await point(board, 'd6').press('Enter');
        await expect(rotate).toBeDisabled();
        await expect(ready).toHaveCount(0);
        await page.setViewportSize(landscape);
        await expectLocation(board, 'd6', [4 / 8, 6 / 8]);
        await expect(point(board, 'd6')).toHaveAccessibleName('d6 Onyx');
        await expect.poll(() => readRed(point(board, 'd6'))).toBeLessThan(100);
        await point(board, 'a7').tap();
        await expect(point(board, 'a7')).toHaveAccessibleName('a7 empty');
        await expect(page.getByRole('listitem')).toHaveText(['b2', 'd7', 'a7', 'd5', 'a1', 'd6×a7']);
        await ready.tap();
        await expectLocation(board, 'd6', [4 / 8, 2 / 8]);
    });

    test(`Reversi keeps White facing the board through a forced pass (${rendering})`, async ({ page }) => {
        await startOrientedGame(page, 'Reversi', rendering);
        const board = page.getByRole('group', { name: 'Reversi board' });
        const ready = page.getByRole('button', { name: /Ready/ });
        await point(board, 'e6').tap();
        await expectLocation(board, 'e6', [4.5 / 8, 2.5 / 8]);
        await expect(point(board, 'f6')).toBeDisabled();
        await ready.tap(readyBeforeKeyboardMove);
        await page.setViewportSize(landscape);
        await expectLocation(board, 'e6', [3.5 / 8, 5.5 / 8]);
        await expect.poll(() => readRed(point(board, 'e6'))).toBeLessThan(60);
        await expect(point(board, 'h1')).toHaveText('1');
        await expect(point(board, 'a8')).toHaveText('a');
        await expect(point(board, 'f6')).toHaveAccessibleName('f6 empty available');
        await point(board, 'f6').press('Enter');
        await expect(point(board, 'e5')).toHaveAccessibleName('e5 White');
        await expect.poll(() => readRed(point(board, 'e5'))).toBeGreaterThan(190);
        await page.setViewportSize(portrait);
        for (const move of forcedPassOpening.slice(2)) {
            await ready.tap();
            await point(board, move).tap();
        }
        await expect(page.getByText(/Black passes/)).toBeVisible();
        await expect(ready).toHaveCount(0);
        await expectLocation(board, 'e3', [3.5 / 8, 2.5 / 8]);
        await point(board, 'e3').tap();
        await expect(page.getByRole('listitem')).toHaveText([...forcedPassOpening, 'e3']);
    });

    test(`Hnefatafl defenders can cancel and capture after Ready (${rendering})`, async ({ page }) => {
        const rotate = await startOrientedGame(page, 'Hnefatafl', rendering);
        const board = page.getByRole('group', { name: 'Hnefatafl board' });
        const ready = page.getByRole('button', { name: /Ready/ });
        await point(board, 'a5').tap();
        await point(board, 'd5').tap();
        await expect(point(board, 'f4')).toBeDisabled();
        await expectLocation(board, 'd5', [3.5 / 11, 6.5 / 11]);
        await ready.tap();
        await expectLocation(board, 'd5', [7.5 / 11, 4.5 / 11]);
        await expect.poll(() => readRed(point(board, 'd5'))).toBeLessThan(120);
        await expect(point(board, 'k1')).toHaveText('1');
        await expect(point(board, 'a11')).toHaveText('a');
        await expect(point(board, 'k1')).toHaveAccessibleDescription('escape');
        await expect(point(board, 'f6')).toHaveAccessibleDescription('throne');
        await expect(point(board, 'f6')).toHaveAccessibleName('f6 king');
        await point(board, 'f4').tap();
        await expect(rotate).toBeDisabled();
        await point(board, 'f4').tap();
        await expect(rotate).toBeEnabled();
        await point(board, 'f4').press('Enter');
        await page.setViewportSize(landscape);
        await expectLocation(board, 'd4', [7.5 / 11, 3.5 / 11]);
        await point(board, 'd4').press('Space');
        await expect(point(board, 'd5')).toHaveAccessibleName('d5 empty');
        await expect(page.getByRole('listitem')).toHaveText(['a5–d5', 'f4–d4']);
        await ready.tap();
        await expectLocation(board, 'd4', [3.5 / 11, 7.5 / 11]);
    });
}

function point(board: Locator, name: string) {
    return board.getByRole('button', { name: new RegExp('^' + name + ' ') });
}

async function expectLocation(board: Locator, name: string, [x, y]: [number, number]) {
    const frame = (await board.boundingBox())!;
    const button = (await point(board, name).boundingBox())!;
    expect((button.x + button.width / 2 - frame.x) / frame.width).toBeCloseTo(x, 2);
    expect((button.y + button.height / 2 - frame.y) / frame.height).toBeCloseTo(y, 2);
}

async function readRed(button: Locator) {
    const { data, info } = await sharp(await button.screenshot()).removeAlpha().raw().toBuffer({
        resolveWithObject: true
    });
    // Sample the face off-centre to avoid the metallic pin on a Hnefatafl shield.
    return data[(Math.floor(info.height / 2) * info.width + Math.floor(info.width * .7)) * info.channels];
}
