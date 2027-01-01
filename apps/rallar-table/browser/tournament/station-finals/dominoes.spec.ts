import { expect, test } from '@playwright/test';

import { playDominoesTurn } from '../../dominoes-turn.ts';
import { createGameNight } from '../../game-night/guest-lobby.ts';
import { movesList } from '../../game-night/won-rounds.ts';
import { startStationFinal } from '../knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('Dominoes covers station hands and broadcasts only the public chain through the finish', async ({ page: host, browser }) => {
    test.setTimeout(180000);
    await createGameNight(host, 1, 'dominoes');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const tablet = await browser.newPage();
    try {
        let exposed = false;
        let sawChain = false;
        tv.on('websocket', (socket) => {
            if (new URL(socket.url()).pathname === '/table-display') {
                socket.on('framereceived', ({ payload }) => {
                    const frame = String(payload);
                    exposed ||= /"(deal|hands?|stock)"\s*:/.test(frame);
                    sawChain ||= /"chain"\s*:\s*\[\[/.test(frame);
                });
            }
        });

        await startStationFinal(host, tablet, tv);
        const hand = tablet.getByRole('group', { name: 'Your hand', includeHidden: true });
        const ready = tablet.getByRole('button', { name: /^Ready for turn · Seat [12]$/ });
        const first = tablet.getByRole('button', { name: 'Ready for turn · Seat 1' });
        await first.click();
        await expect(hand.getByRole('button')).toHaveCount(7);
        const opening = await hand.ariaSnapshot();
        await tablet.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        await expect(first).toBeVisible();
        await expect(hand).toHaveCount(0);
        await tablet.reload();
        await expect(first).toBeVisible();
        const outcome = /^(Ruby won|Ivory won|Draw)$/;
        const result = tablet.getByText(outcome);
        const moves = movesList(tablet);
        for (let turn = 0; turn < 60; turn++) {
            await expect(ready.or(result)).toBeVisible();
            await expect(hand).toHaveCount(0);
            if (await result.isVisible()) {
                break;
            }
            await ready.click();
            if (turn === 0) {
                expect(await hand.ariaSnapshot() === opening).toBe(true);
            }
            await playDominoesTurn(tablet);
            await expect(moves.nth(turn)).toBeAttached();
            if (turn === 0) {
                await expect(tablet.getByRole('button', { name: 'Ready for turn · Seat 2' })).toBeVisible();
                await expect(tv.getByRole('group', { name: 'Chain' }).getByRole('img')).toHaveCount(1);
            }
        }

        await expect(result).toBeVisible();
        const finish = await result.innerText();
        const placements = await moves.filter({ hasText: / (left|right)$/ }).count();
        const reason = /went out · \d+ points?|Blocked · /;
        for (const screen of [tablet, host, tv]) {
            await expect(screen.getByText(finish, { exact: true })).toBeVisible();
            const board = screen.getByRole('group', { name: 'Dominoes board' });
            await expect(board.getByRole('img')).toHaveCount(placements);
            await expect(board.getByText(reason)).toBeVisible();
            await expect(board.getByRole('button', { includeHidden: true })).toHaveCount(0);
        }
        await expect(tv.getByText(reason)).toBeInViewport();
        expect(sawChain).toBe(true);
        expect(exposed).toBe(false);
    }
    finally {
        await Promise.all([tablet.close(), tv.close()]);
    }
});
