import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocket } from 'ws';

import { attachTables } from '../../server/attach-tables.ts';
import { play } from '../players.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('players still at the board can reopen the lobby after referee loss and see the interrupted round', async ({ browser, page }) => {
    test.setTimeout(60000);
    const guest = await browser.newPage();
    const players = [page, guest];
    const peers = new Set<WebSocket>();
    let replacement = '';
    for (const player of players) {
        await player.routeWebSocket('**/table-round', (socket) => {
            const host = replacement || new URL(socket.url()).host;
            const peer = new WebSocket('ws://' + host + '/table-round', { origin: 'http://' + host });
            peers.add(peer);
            peer.on('message', (frame) => socket.send(frame.toString()));
            peer.on('close', (code) => {
                peers.delete(peer);
                void socket.close({ code: code === 1006 ? 1000 : code });
            });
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
    }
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
    replacement = '127.0.0.1:' + address.port;
    try {
        for (const peer of peers) {
            peer.terminate();
        }
        for (const player of players) {
            await player.getByRole('button', { name: 'Reconnect', exact: true }).click();
            await expect(player.getByText(/Round unavailable/)).toBeVisible();
        }
        for (const player of players) {
            await player.getByRole('button', { name: 'Reopen lobby' }).click();
            await player.getByRole('button', { name: 'Resume seat' }).click();
        }
        for (const player of players) {
            await expect(player.getByText(/interrupted.*no winner/i)).toBeVisible();
            await expect(player.getByRole('group', { name: 'Checkers board' })).toBeHidden();
        }
        await page.getByRole('button', { name: 'Release table' }).click();
        await page.getByRole('button', { name: 'End interrupted round' }).click();
        for (const player of players) {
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
    await expect(guest.getByRole('button', { name: 'Resume seat' })).toBeVisible();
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
    await expect(guest.getByText('Could not verify access.')).toBeVisible();
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    await expect(guest.getByRole('button', { name: 'b4 red' })).toBeVisible();
    await play(guest, ['b6', 'a5']);
    await expect(page.getByText('Your turn')).toBeVisible();
    await guest.close();
});

async function startRound(page: Page, guest: Page) {
    await createGameNight(page);
    await admit(guest, await copyInvitation(page), 'Cam');
    await takeSeat(page);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await play(page, ['a3', 'b4']);
    await expect(guest.getByText('Your turn')).toBeVisible();
}
