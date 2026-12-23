import { expect, test, type Page } from '@playwright/test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';

import { attachTables } from '../../server/attach-tables.ts';
import { play } from '../players.ts';
import { copyInvitation, createGameNight, join, openInvitation } from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('both players reloading after referee loss see an interruption until the host releases', async ({ browser, page }) => {
    test.setTimeout(60000);
    const guest = await browser.newPage();
    await startRound(page, guest);

    // Keep the live event API and replace only the in-memory referee.
    const server = createServer();
    attachTables(server, new URL(page.url()).origin);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing replacement referee');
    }
    const host = '127.0.0.1:' + address.port;
    const peers = new Set<WebSocket>();
    try {
        for (const player of [page, guest]) {
            await player.routeWebSocket('**/table-round', (socket) => {
                const peer = new WebSocket('ws://' + host + '/table-round', { origin: 'http://' + host });
                peers.add(peer);
                peer.on('message', (frame) => socket.send(frame.toString()));
                peer.on('close', () => void socket.close());
                socket.onClose(() => peer.close());
                socket.onMessage((frame) => {
                    if (peer.readyState === WebSocket.OPEN) {
                        peer.send(frame);
                    }
                    else {
                        peer.once('open', () => peer.send(frame));
                    }
                });
            });
            await player.reload();
        }
        for (const player of [page, guest]) {
            await player.getByRole('button', { name: 'Resume seat' }).click();
        }
        for (const player of [page, guest]) {
            await expect(player.getByText(/interrupted.*no winner/i)).toBeVisible();
            await expect(player.getByRole('group', { name: 'Checkers board' })).toBeHidden();
        }
        await page.getByRole('button', { name: 'Release table' }).click();
        await page.getByRole('button', { name: 'Confirm release' }).click();
        for (const player of [page, guest]) {
            await takeSeat(player);
        }
        await expect(page.getByText('Your turn')).toBeVisible();
    }
    finally {
        for (const peer of peers) {
            peer.terminate();
        }
        server.close();
        await guest.close();
    }
});

test('a seat still held after a verification denial lets the player reconnect', async ({ browser, page }) => {
    const guest = await browser.newPage();
    await startRound(page, guest);
    await guest.reload();
    let deny = true;
    await guest.routeWebSocket('**/table-round', async (socket) => {
        if (deny) {
            deny = false;
            await socket.close({ code: 4001 });
            return;
        }
        socket.connectToServer();
    });
    await guest.getByRole('button', { name: 'Resume seat' }).click();
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    await expect(guest.getByRole('button', { name: 'b4 red' })).toBeVisible();
    await play(guest, ['b6', 'a5']);
    await expect(page.getByText('Your turn')).toBeVisible();
    await guest.close();
});

async function startRound(page: Page, guest: Page) {
    await createGameNight(page);
    await openInvitation(guest, await copyInvitation(page));
    await join(guest, 'Cam');
    await takeSeat(page);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await play(page, ['a3', 'b4']);
    await expect(guest.getByText('Your turn')).toBeVisible();
}

async function takeSeat(player: Page) {
    await player.getByRole('button', { name: 'Play next' }).click();
    await player.getByRole('button', { name: 'Take seat' }).click();
}

test('a blocked recovery marker leaves a retry path when storage returns', async ({ browser, page }) => {
    const guest = await browser.newPage();
    await createGameNight(page);
    await openInvitation(guest, await copyInvitation(page));
    await join(guest, 'Cam');
    await takeSeat(page);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await guest.evaluate(() => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (this === localStorage) {
                throw new DOMException('Full', 'QuotaExceededError');
            }
            write.call(this, key, value);
        };
    });
    await takeSeat(guest);
    await expect(page.getByText(/Waiting for reconnect/)).toBeVisible();
    await expect(guest.getByText(/browser storage/)).toBeVisible();
    await guest.reload();
    await guest.getByRole('button', { name: 'Resume seat' }).click();
    await expect(guest.getByText('You · Ivory')).toBeVisible();
    await guest.close();
});
