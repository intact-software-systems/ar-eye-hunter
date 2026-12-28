import { expect, test, type Locator } from '@playwright/test';
import sharp from 'sharp';

import {
    play,
    readBoard,
    reconnect,
    startTable
} from '../players.ts';
import { installReplyInterruption, interruptRepliesUntilOffline } from './interrupt-replies.ts';

const phone = { width: 390, height: 844 };
const move = /^[a-i][0-9][a-i][0-9]$/;

test.describe('Xiangqi on a phone without WebGL', () => {
    test.use({ hasTouch: true, viewport: phone, reducedMotion: 'reduce' });

    test('plays both sides against the computer without a Rallar connection', async ({ page }, info) => {
        await page.addInitScript(() => {
            HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
                apply(getContext, canvas, args) {
                    return args[0].startsWith('webgl') ? null : Reflect.apply(getContext, canvas, args);
                }
            });
        });
        await page.route('/api/**', (route) => route.abort());
        await page.goto('/');
        await page.getByRole('button', { name: /\bXiangqi\b/ }).tap();
        await page.getByText('How to play').tap();
        await expect(page.getByText(/jump exactly one piece/i)).toBeVisible();
        await page.getByRole('button', { name: 'Easy' }).tap();
        await page.getByRole('button', { name: /Start game/ }).tap();

        const board = page.getByRole('group', { name: 'Xiangqi board' });
        await expect(board.getByRole('button')).toHaveCount(90);
        await expect(board.getByRole('button').first()).toHaveAccessibleName(/^a9 /);
        await expect(page.locator('canvas')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);
        await expect(page.getByText('You · Red')).toBeVisible();
        const cannon = board.getByRole('button', { name: 'b2 Red cannon available' });
        await page.getByRole('button', { name: 'Chinese characters' }).tap();
        await expect(cannon).toContainText('炮');
        const horse = board.getByRole('button', { name: /^b9 Black horse/ });
        await expect(horse).toContainText('馬');
        const symbol = await readPieceSymbol(horse);
        await cannon.tap();
        await expect(board.getByRole('button', { name: 'b7 Black cannon' })).toBeDisabled();
        await page.screenshot({ path: info.outputPath('phone.png') });
        await expect(horse).toBeEnabled();
        expect((await readPieceSymbol(horse)).equals(symbol), 'The capture marker leaves the horse readable').toBe(
            true
        );
        await horse.tap();
        const moves = page.getByRole('listitem');
        await expect(moves).toHaveText(['b2b9', move]);
        await page.getByRole('button', { name: 'Resign', exact: true }).tap();
        await page.getByRole('button', { name: 'Confirm resignation' }).tap();
        await expect(page.getByText('You lost')).toBeVisible();

        await page.getByRole('button', { name: 'Rematch' }).tap();
        await expect(page.getByText('You · Black')).toBeVisible();
        await expect(board.getByRole('button').first()).toHaveAccessibleName(/^i0 /);
        await expect(moves).toHaveText([move]);
        await board.getByRole('button', { name: 'a6 Black soldier available' }).press('Enter');
        await board.getByRole('button', { name: /^a5 / }).press('Space');
        await expect(moves).toHaveText([move, 'a6a5', move]);
    });
});

test(
    'Xiangqi friends recover a screened capture, deliver double cannon mate and reverse seats',
    async ({ browser }, info) => {
        test.setTimeout(120000);
        const host = await browser.newPage();
        const guest = await browser.newPage({ viewport: phone, hasTouch: true, reducedMotion: 'reduce' });
        await installReplyInterruption(guest);
        await startTable(host, guest, /\bXiangqi\b/);
        await expect(host.getByText('You · Red')).toBeVisible();
        await expect(host.locator('canvas')).toBeVisible();
        await expect(guest.getByText('You · Black')).toBeVisible();
        await expect(guest.getByRole('button', { name: /^h7 Black cannon/ })).toBeDisabled();
        const opening = await readBoard(host, 'Xiangqi board', 90);
        await host.screenshot({ path: info.outputPath('desktop.png') });
        await play(host, ['b2', 'e2']);
        await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
        await guest.getByRole('button', { name: 'h7 Black cannon available' }).tap();
        await expect(guest.getByRole('button', { name: /^h2 Red cannon/ })).toBeDisabled();

        await interruptRepliesUntilOffline(guest);
        await guest.getByRole('button', { name: 'h0 Red horse available' }).tap();
        const hostMoves = host.getByRole('listitem');
        const guestMoves = guest.getByRole('listitem');
        const accepted = ['b2e2', 'h7h0'];
        await expect(hostMoves).toHaveText(accepted);
        await expect(guestMoves).toHaveText(['b2e2']);
        await expect(guest.getByText('Waiting for the host to confirm…')).toBeVisible();
        await reconnect(guest);
        await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
        await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
        await expect(hostMoves).toHaveText(accepted);
        await expect(guestMoves).toHaveText(accepted);
        await expect(guest.getByRole('button', { name: 'h0 Black cannon' })).toBeDisabled();
        expect(await readBoard(guest, 'Xiangqi board', 90)).toEqual(await readBoard(host, 'Xiangqi board', 90));
        await guest.screenshot({ path: info.outputPath('recovered.png') });

        await play(host, ['e2', 'e6']);
        await play(guest, ['a6', 'a5']);
        await play(host, ['h2', 'h5']);
        await play(guest, ['i6', 'i5']);
        await play(host, ['h5', 'e5']);
        await expect(host.getByText('You won')).toBeVisible();
        await expect(guest.getByText('You lost')).toBeVisible();
        for (const player of [host, guest]) {
            await expect(player.getByText('Checkmate', { exact: true })).toBeVisible();
            await expect(player.getByRole('listitem')).toHaveText([
                ...accepted,
                'e2e6',
                'a6a5',
                'h2h5',
                'i6i5',
                'h5e5'
            ]);
            await expect(player.getByRole('button', { name: / available$/ })).toHaveCount(0);
            await player.getByRole('button', { name: 'Rematch', exact: true }).click();
        }

        await expect(guest.getByText('You · Red')).toBeVisible();
        await expect(host.getByText('You · Black')).toBeVisible();
        for (const player of [host, guest]) {
            await expect(player.getByRole('listitem')).toHaveCount(0);
            expect(await readBoard(player, 'Xiangqi board', 90)).toEqual(opening);
        }
        await play(guest, ['a3', 'a4']);
        await expect(hostMoves).toHaveText(['a3a4']);
        await guest.close();
        await host.close();
    }
);

async function readPieceSymbol(point: Locator) {
    const image = sharp(await point.screenshot());
    const { width, height } = await image.metadata();
    return image.extract({
        left: Math.floor(width / 4),
        top: Math.floor(height / 4),
        width: Math.floor(width / 2),
        height: Math.floor(height / 2)
    }).raw().toBuffer();
}
