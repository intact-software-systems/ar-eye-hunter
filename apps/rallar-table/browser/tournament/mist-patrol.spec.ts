import { expect, test } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import {
    addPlayers,
    connectTablet,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const game = 'mist-patrol';
const name = 'Mist Patrol';
test(name + ' league alternates with Checkers and plays at a shared station', async ({ page, browser }) => {
    test.setTimeout(180000);
    await createGameNight(page, 1, game);
    await expect(page.getByRole('button', { name: 'Pair TV' })).toBeVisible({ timeout: 60000 });
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, page);
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('round-robin');
    const alternate = page.getByLabel('Alternate games');
    await expect(alternate).toContainText(name + ' and Checkers');
    await alternate.click();
    await expect(alternate).toBeChecked();
    await addPlayers(page, ['Ari', 'Bo', 'Cal']);
    const tablet = await browser.newPage();
    const seen = new Set<number>();
    let privateFrame = false;
    tablet.on('websocket', (socket) => {
        if (socket.url().endsWith('/table-station')) {
            socket.on('framereceived', ({ payload }) => {
                const frame = String(payload);
                const position = JSON.parse(frame).assignment?.view.match?.position;
                if (position) {
                    seen.add(position.side);
                    privateFrame ||= frame.includes('orders') ||
                        position.board.some((marker: { seat: number; role: string | null; } | null) =>
                            marker && marker.seat !== position.side && marker.role !== null
                        );
                }
            });
        }
    });
    await connectTablet(page, tablet);
    await expect(page.getByText(/about 45 minutes from start at 15/)).toBeVisible();
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await expect(page.getByText(name + ' results')).toBeVisible();
    await page.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
    const board = tablet.getByRole('group', { name: name + ' board' });
    await expect(board).toHaveCount(0);
    await readyTablet(tablet);
    const deploy = tablet.getByRole('button', { name: 'Deploy patrol' });
    const first = tablet.getByRole('button', { name: 'Ready for turn · Seat 1' });
    await expect(first).toBeVisible();
    await expect(deploy).toHaveCount(0);
    await first.click();
    await expect(deploy).toBeVisible();
    await tablet.reload();
    await expect(first).toBeVisible();
    await expect(deploy).toHaveCount(0);
    await first.click();
    await tablet.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect(deploy).toHaveCount(0);
    await first.click();
    await tablet.getByRole('button', { name: 'Deploy patrol' }).click();
    await expect(deploy).toHaveCount(0);
    await expect(tablet.getByText('to move · Seat 2')).toBeVisible();
    await expect(tv.getByText('Red deployed')).toBeInViewport();
    for (const device of [page, tv]) {
        await expect(device.getByRole('button', { name: 'Deploy patrol' })).toHaveCount(0);
    }
    await tablet.getByRole('button', { name: 'Ready for turn · Seat 2' }).click();
    await expect(deploy).toBeVisible();
    expect(seen).toEqual(new Set([0, 1]));
    expect(privateFrame).toBe(false);
    await deploy.click();
    await expect(first).toBeVisible();
    await expect(board).toHaveCount(0);
    await tablet.reload();
    await expect(first).toBeVisible();
    await first.click();
    await expect(tablet.getByRole('button', { name: /A1.*Lark/ })).toBeVisible();
    await expect(tablet.getByRole('button', { name: /Blue.*hidden/ })).toHaveCount(3);
    const moves = ['A1 A2', 'B5 B4', 'A2 A3', 'B4 B5', 'C1 C2', 'B5 B4', 'C2 C3', 'B4 B5'];
    for (const [index, move] of moves.entries()) {
        if (index > 0) {
            await tablet.getByRole('button', { name: 'Ready for turn · Seat ' + (index % 2 + 1) }).click();
        }
        for (const cell of move.split(' ')) {
            await tablet.getByRole('button', { name: new RegExp('^' + cell + ' ') }).click();
        }
        await expect(tablet.getByRole('button', { name: 'Deploy patrol' })).toHaveCount(0);
    }
    await expect(tv.getByText(/Held both beacons/).first()).toBeVisible();
    expect(privateFrame).toBe(false);
    await Promise.all([tablet.close(), tv.close()]);
});
