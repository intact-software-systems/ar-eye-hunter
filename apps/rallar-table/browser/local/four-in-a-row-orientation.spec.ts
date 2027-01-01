import {
    expect,
    test,
    type Locator
} from '@playwright/test';
import sharp from 'sharp';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

for (const rendering of ['canvas', 'flat']) {
    test(`Four in a Row faces the next player after Ready with gravity intact (${rendering})`, async ({ page }) => {
        if (rendering === 'flat') {
            await page.addInitScript(() => {
                HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
                    apply(getContext, canvas, args) {
                        return args[0].startsWith('webgl') ? null : Reflect.apply(getContext, canvas, args);
                    }
                });
            });
        }
        await page.goto('/');
        await page.getByRole('button', { name: /Four in a Row/ }).tap();
        await page.getByRole('button', { name: 'Same Screen', exact: true }).tap();
        await page.getByRole('button', { name: 'Pass and play' }).tap();
        const facePlayer = page.getByLabel('Face the active player');
        await expect(facePlayer).not.toBeChecked();
        await facePlayer.check();
        await page.getByRole('button', { name: /Start game/ }).tap();

        const board = page.getByRole('group', { name: 'Four in a Row board' });
        const columns = board.getByRole('button');
        const ready = page.getByRole('button', { name: /Ready/ });
        await expect(board.locator('canvas')).toBeVisible({ visible: rendering === 'canvas' });
        await columns.first().tap();
        await expect(columns.first()).toHaveAccessibleName('Column 1 Red');
        await expect(columns.first()).toBeDisabled();
        await expect.poll(() => readBottomSlots(board)).toEqual(['Red', 'empty', 'empty', 'empty']);
        await ready.tap();
        await expect(columns).toHaveText(['7', '6', '5', '4', '3', '2', '1']);
        await expect(columns.last()).toHaveAccessibleName('Column 1 Red available');
        await page.setViewportSize({ width: 844, height: 390 });
        await expect.poll(() => readBottomSlots(board)).toEqual(['empty', 'empty', 'Red', 'empty']);
        expect((await columns.first().boundingBox())!.x).toBeLessThan((await columns.last().boundingBox())!.x);

        await columns.first().press('Enter');
        await expect.poll(() => readBottomSlots(board)).toEqual(['Gold', 'empty', 'Red', 'empty']);
        await ready.tap();
        await expect(columns.first()).toHaveAccessibleName('Column 1 Red available');
        await expect.poll(() => readBottomSlots(board)).toEqual(['Red', 'empty', 'Gold', 'empty']);
        await columns.nth(3).tap();
        await ready.tap();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect.poll(() => readBottomSlots(board)).toEqual(['Gold', 'empty', 'Red', 'empty']);
        await facePlayer.uncheck();
        await expect.poll(() => readBottomSlots(board)).toEqual(['Red', 'empty', 'Gold', 'empty']);
        await facePlayer.check();
        await expect(columns.last()).toHaveAccessibleName('Column 1 Red available');
        await columns.last().press('Space');
        await expect.poll(() => readBottomSlots(board)).toEqual(['Gold', 'empty', 'Red', 'Gold']);
        await ready.tap();
        await expect.poll(() => readBottomSlots(board)).toEqual(['Red', 'Gold', 'Gold', 'empty']);
        await expect(page.getByRole('listitem')).toHaveText(['1', '7', '4', '1']);
        for (const column of [2, 7, 2, 7, 2]) {
            await board.getByRole('button', { name: 'Column ' + column }).tap();
            await ready.tap();
        }
        await columns.first().tap();
        await expect(page.getByRole('status')).toContainText('Player 2 won');
        await expect(ready).toHaveCount(0);
        await expect(columns.first()).toHaveAccessibleName('Column 7 Gold, Gold, Gold, Gold');
        await expect.poll(() => readBottomSlots(board)).toEqual(['Gold', 'Gold', 'Red', 'Gold']);
    });
}

async function readBottomSlots(board: Locator) {
    const { data, info } = await sharp(await board.screenshot()).removeAlpha().raw().toBuffer({
        resolveWithObject: true
    });
    function disc(column: number, row: number) {
        const x = Math.floor(info.width * (column + .5) / 7);
        const y = Math.floor(info.height * (5.5 - row) / 6);
        const offset = (y * info.width + x) * info.channels;
        const red = data[offset];
        const green = data[offset + 1];
        return red < 120 ? 'empty' : green > 125 ? 'Gold' : 'Red';
    }
    return [disc(0, 0), disc(0, 1), disc(6, 0), disc(6, 1)];
}
