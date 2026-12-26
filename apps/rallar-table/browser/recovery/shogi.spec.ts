import { expect, test } from '@playwright/test';

import {
    play,
    readBoard,
    reconnect,
    startTable
} from '../players.ts';
import { installReplyInterruption, interruptRepliesUntilOffline } from './interrupt-replies.ts';

test.describe('Shogi on a phone without WebGL', () => {
    test.use({
        hasTouch: true,
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce'
    });
    test('plays both sides against the computer without a Rallar connection', async ({ page }) => {
        await page.addInitScript(() => {
            HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
                apply(getContext, canvas, args) {
                    return args[0].startsWith('webgl') ? null : Reflect.apply(getContext, canvas, args);
                }
            });
        });
        await page.route('/api/**', (route) => route.abort());
        await page.goto('/');
        await page.getByRole('button', { name: /\bShogi\b/ }).click();
        await page.getByText('How to play').click();
        await expect(page.getByText(/a knight jumps two forward and one sideways/i)).toBeVisible();
        await page.getByRole('button', { name: 'Easy' }).click();
        await page.getByRole('button', { name: /Start game/ }).tap();
        const board = page.getByRole('group', { name: 'Shogi board' });
        await expect(board.getByRole('button')).toHaveCount(81);
        await expect(board.getByRole('button').first()).toHaveAccessibleName(/^9a /);
        await expect(page.locator('canvas')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        await expect(page.getByText('You · Sente')).toBeVisible();
        const pawn = board.getByRole('button', { name: '7g Sente pawn available' });
        await page.getByRole('button', { name: 'Kanji' }).tap();
        await expect(pawn).toContainText('歩');
        await pawn.tap();
        await board.getByRole('button', { name: /^7f / }).tap();
        const moves = page.getByRole('listitem');
        await expect(moves).toHaveText(['7g7f', /^[1-9][a-i][1-9][a-i]$/]);
        await page.getByRole('button', { name: 'Resign', exact: true }).click();
        await page.getByRole('button', { name: 'Confirm resignation' }).click();
        await expect(page.getByText('You lost')).toBeVisible();
        await page.getByRole('button', { name: 'Rematch' }).click();
        await expect(page.getByText('You · Gote')).toBeVisible();
        await expect(board.getByRole('button').first()).toHaveAccessibleName(/^1i /);
        await expect(moves).toHaveCount(1);
        await board.getByRole('button', { name: '3c Gote pawn available' }).press('Enter');
        await board.getByRole('button', { name: /^3d / }).press('Space');
        await expect(moves).toHaveText([/./, '3c3d', /./]);
    });
});

test('Shogi friends recover a promoted capture, drop the bishop for check and mate, then reverse seats', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        reducedMotion: 'reduce'
    });
    await installReplyInterruption(guest);
    await startTable(host, guest, /\bShogi\b/);
    await expect(host.getByText('You · Sente')).toBeVisible();
    await expect(host.locator('canvas')).toBeVisible();
    await expect(guest.getByText('You · Gote')).toBeVisible();
    await expect(guest.getByRole('button', { name: /^3c Gote pawn/ })).toBeDisabled();
    await play(host, ['7g', '7f']);
    await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
    await guest.getByRole('button', { name: '3c Gote pawn available' }).tap();
    await expect(guest.getByRole('button', { name: /^3e / })).toBeDisabled();
    await guest.getByRole('button', { name: /^3d / }).tap();

    const hostMoves = host.getByRole('listitem');
    const guestMoves = guest.getByRole('listitem');
    await play(host, ['8h', '2b']);
    await expect(host.getByRole('button', { name: 'Promote', exact: true })).toBeVisible();
    await host.getByRole('button', { name: 'Cancel' }).click();
    await expect(hostMoves).toHaveText(['7g7f', '3c3d']);
    await expect(guestMoves).toHaveText(['7g7f', '3c3d']);
    await play(host, ['5g', '8h', '2b']);
    await host.getByRole('button', { name: 'Promote', exact: true }).press('Enter');
    const capture = ['7g7f', '3c3d', '8h2b+'];
    await expect(guestMoves).toHaveText(capture);
    const bishop = guest.getByRole('group', { name: 'Sente hand' }).getByRole('button', { name: 'Drop bishop' });
    await expect(bishop).toHaveAccessibleDescription('1 in hand');
    await interruptRepliesUntilOffline(guest);
    await play(guest, ['4a', '5b']);
    const accepted = [...capture, '4a5b'];
    await expect(hostMoves).toHaveText(accepted);
    await expect(guestMoves).toHaveText(capture);
    await expect(guest.getByText('Waiting for the host to confirm…')).toBeVisible();
    await reconnect(guest);
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(hostMoves).toHaveText(accepted);
    await expect(guestMoves).toHaveText(accepted);
    expect(await readBoard(guest, 'Shogi board', 81)).toEqual(await readBoard(host, 'Shogi board', 81));
    await expect(guest.getByRole('button', { name: /^2b Sente horse/ })).toBeVisible();
    await expect(bishop).toBeDisabled();

    const drop = host.getByRole('button', { name: 'Drop bishop' });
    await expect(drop).toHaveAccessibleDescription('1 in hand');
    await drop.click();
    await expect(host.getByRole('button', { name: '4b empty available' })).toBeEnabled();
    await expect(host.getByRole('button', { name: /^5a Gote king/ })).toBeDisabled();
    await host.getByRole('button', { name: /^4b / }).click();
    await expect(guest.getByText('Gote in check')).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Drop bishop' })).toBeHidden();
    await play(guest, ['5a', '4a']);
    await play(host, ['2b', '3a']);
    await expect(host.getByText('You won')).toBeVisible();
    await expect(guest.getByText('You lost')).toBeVisible();
    for (const player of [host, guest]) {
        await expect(player.getByText('Checkmate', { exact: true })).toBeVisible();
        await expect(player.getByRole('listitem')).toHaveText([...capture, '4a5b', 'B*4b', '5a4a', '2b3a']);
        await expect(player.getByRole('button', { name: / available$/ })).toHaveCount(0);
        await player.getByRole('button', { name: 'Rematch', exact: true }).click();
    }

    await expect(guest.getByText('You · Sente')).toBeVisible();
    await expect(host.getByText('You · Gote')).toBeVisible();
    await expect(guestMoves).toHaveCount(0);
    await expect(hostMoves).toHaveCount(0);
    await expect(host.getByRole('group', { name: 'Sente hand' })).toContainText('Empty');
    await play(guest, ['7g', '7f']);
    await play(host, ['3c', '3d']);
    await play(guest, ['8h', '2b']);
    await guest.getByRole('button', { name: 'Stay unpromoted' }).tap();
    await expect(hostMoves).toHaveText(['7g7f', '3c3d', '8h2b']);
    await expect(host.getByRole('button', { name: /^2b Sente bishop/ })).toBeVisible();
    await guest.close();
    await host.close();
});
