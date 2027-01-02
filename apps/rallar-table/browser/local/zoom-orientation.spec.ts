import {
    expect,
    test,
    type Locator,
    type Page
} from '@playwright/test';
import sharp from 'sharp';

import { startOrientedGame } from './start-oriented-game.ts';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

async function panAndTapRight(page: Page, middle: Locator, right: Locator) {
    const width = (await middle.boundingBox())!.width;
    await page.getByRole('button', { name: 'Zoom in' }).tap();
    await middle.scrollIntoViewIfNeeded();
    const box = (await middle.boundingBox())!;
    expect(box.width).toBeGreaterThan(width);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 60, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await middle.boundingBox())!.x).toBeLessThan(box.x);
    await expect(page.getByRole('listitem')).toHaveCount(3);
    expect((await right.boundingBox())!.x).toBeGreaterThan((await middle.boundingBox())!.x);
    await right.tap();
    await page.getByRole('button', { name: /Zoom out|Fit board/ }).tap();
}

async function readStone(cell: Locator) {
    const { data, info } = await sharp(await cell.screenshot()).removeAlpha().raw().toBuffer({
        resolveWithObject: true
    });
    // Sample inside the stone but clear of the latest-move ring and the grid lines.
    const offset = (Math.floor(info.height * .63) * info.width + Math.floor(info.width * .68)) * info.channels;
    const [red, green, blue] = data.subarray(offset, offset + 3);
    if (blue > red + 40) {
        return 'Blue';
    }
    if (red > green * 2) {
        return 'Red';
    }
    return red < 110 ? 'Black' : 'board';
}

for (const rendering of ['canvas', 'flat'] as const) {
    for (
        const [title, startPoint, corner, right, middle, target] of [
            ['9×9 Go', 'A9', 'J1', 'H1', 'E5', 'D5'],
            ['13×13 Go', 'A13', 'N1', 'M1', 'G7', 'F7'],
            ['19×19 Go', 'A19', 'T1', 'S1', 'K10', 'J10']
        ] as const
    ) {
        test(`Go from ${startPoint} to ${right} after handover (${rendering})`, async ({ page }) => {
            await startOrientedGame(page, title, rendering);
            const board = page.getByRole('group', { name: 'Go board' });
            const opening = board.getByLabel(startPoint + ', Black');
            const opposite = board.getByLabel(corner + ', empty');
            const ready = page.getByRole('button', { name: /Ready/ });
            await board.getByLabel(startPoint + ', empty').tap();
            await expect(opposite).toBeDisabled();
            expect((await opening.boundingBox())!.x).toBeLessThan((await opposite.boundingBox())!.x);
            await ready.tap();
            await page.setViewportSize({ width: 844, height: 390 });
            const first = (await opposite.boundingBox())!;
            const last = (await opening.boundingBox())!;
            expect(first.x).toBeLessThan(last.x);
            expect(first.y).toBeLessThan(last.y);
            await expect.poll(() => readStone(opening)).toBe('Black');
            await opposite.press('ArrowRight');
            await expect(board.getByLabel(right + ', empty')).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(board.getByLabel(right + ', White')).toBeVisible();
            await ready.tap();
            expect((await opening.boundingBox())!.x).toBeLessThan((await opposite.boundingBox())!.x);
            await expect(page.getByRole('listitem')).toHaveText(['Black · ' + startPoint, 'White · ' + right]);
            await page.setViewportSize({ width: 390, height: 844 });
            await board.getByRole('button', { name: 'Pass', exact: true }).tap();
            await ready.tap();
            const point = board.getByLabel(target + ', empty');
            if (middle === 'E5') {
                await point.tap();
            }
            else {
                await panAndTapRight(page, board.getByLabel(middle + ', empty'), point);
            }
            await expect(page.getByRole('listitem').nth(3)).toHaveText('White · ' + target);
            await expect(board.getByLabel(target + ', White')).toBeVisible();
        });
    }

    test(`Hex keeps the opening transpose and moves aligned on the skewed board (${rendering})`, async ({ page }) => {
        await startOrientedGame(page, 'Hex', rendering);
        const board = page.getByRole('group', { name: 'Hex board' });
        const ready = page.getByRole('button', { name: /Ready/ });
        await board.getByLabel('D6 empty available').tap();
        await expect(board.getByLabel('K11 empty')).toBeDisabled();
        await ready.tap();
        await page.setViewportSize({ width: 844, height: 390 });
        const corner = board.getByLabel('K11 empty available');
        const first = (await corner.boundingBox())!;
        const last = (await board.getByLabel('A1 empty available').boundingBox())!;
        expect(first.x).toBeLessThan(last.x);
        expect(first.y).toBeLessThan(last.y);
        await expect.poll(() => readStone(board.getByLabel('D6 Red'))).toBe('Red');
        await page.getByRole('button', { name: 'Swap opening' }).tap();
        await expect.poll(() => readStone(board.getByLabel('F4 Blue'))).toBe('Blue');
        await ready.tap();
        await board.getByLabel('A1 empty available').tap();
        await ready.tap();
        await page.setViewportSize({ width: 390, height: 844 });
        await panAndTapRight(page, board.getByLabel('F6 empty available'), board.getByLabel('E6 empty available'));
        await ready.tap();
        await board.getByLabel('A2 empty available').tap();
        await ready.tap();
        await corner.press('ArrowDown');
        await expect(board.getByLabel('K10 empty available')).toBeFocused();
        await page.keyboard.press('Space');
        await ready.tap();
        await expect(page.getByRole('listitem')).toHaveText(['D6', 'Swap D6 → F4', 'A1', 'E6', 'A2', 'K10']);
        await expect.poll(() => readStone(board.getByLabel('K10 Blue'))).toBe('Blue');
    });
}
