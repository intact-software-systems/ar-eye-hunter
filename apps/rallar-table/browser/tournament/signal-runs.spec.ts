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

const game = 'signal-runs';
const name = 'Signal Runs';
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
                    privateFrame ||= position.rack?.length !== 5 || /"deal"|"racks"|"stock"/.test(frame);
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
    const rack = tablet.getByRole('group', { name: 'Your rack' });
    const first = tablet.getByRole('button', { name: 'Ready for turn · Seat 1' });
    await expect(first).toBeVisible();
    await expect(rack).toHaveCount(0);
    await first.click();
    await expect(rack).toBeVisible();
    await tablet.reload();
    await expect(first).toBeVisible();
    await expect(rack).toHaveCount(0);
    await first.click();
    await tablet.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect(rack).toHaveCount(0);
    await first.click();
    await tablet.getByRole('button', { name: 'Draw tile' }).click();
    await expect(rack).toHaveCount(0);
    await expect(tablet.getByText('to move · Seat 2')).toBeVisible();
    await expect(tv.getByText('Red drew a tile')).toBeInViewport();
    for (const device of [page, tv]) {
        await expect(device.getByRole('group', { name: 'Your rack' })).toHaveCount(0);
    }
    await tablet.getByRole('button', { name: 'Ready for turn · Seat 2' }).click();
    await expect(rack.getByRole('button')).toHaveCount(5);
    expect(seen).toEqual(new Set([0, 1]));
    expect(privateFrame).toBe(false);
    let interrupted = false;
    await tablet.routeWebSocket('**/table-station', (socket) => {
        const referee = socket.connectToServer();
        socket.onMessage((message) => {
            if (interrupted || (typeof message === 'string' && JSON.parse(message).command?.type === 'turn')) {
                interrupted = true;
                void socket.close();
                void referee.close();
            }
            else {
                referee.send(message);
            }
        });
    });
    await tablet.getByRole('button', { name: 'Draw tile' }).click();
    await expect(rack).toHaveCount(0);
    await expect(tablet.getByText('Connection lost · reconnecting')).toBeVisible();
    await Promise.all([tablet.close(), tv.close()]);
});
