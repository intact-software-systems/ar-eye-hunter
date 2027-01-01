import { expect, test } from '@playwright/test';

import { deployFleet } from '../battleship/deploy-fleet.ts';
import { play } from '../players.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    join,
    openInvitation,
    takeSeat
} from './guest-lobby.ts';
import { pairDisplay } from './pair-display.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const tvSizes = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }];

test('after a finished match both players may save the app, and a paired TV keeps the board and their scores', async ({ browser, page: host }) => {
    test.setTimeout(60000);
    await createGameNight(host, 1, 'four-in-a-row');
    const guest = await browser.newPage();
    await openInvitation(guest, await copyInvitation(host));
    const offer = { name: 'Save as an app' };
    await expect(guest.getByRole('button', { name: 'Join', exact: true })).toBeVisible();
    await expect(guest.getByRole('button', offer)).toBeHidden();
    await join(guest, 'Bea');
    const tv = await browser.newPage();
    await pairDisplay(tv, host);
    await takeSeat(host);
    await takeSeat(guest);
    for (const [index, column] of [1, 5, 2, 5, 3, 5, 4].entries()) {
        await play(index % 2 ? guest : host, ['Column ' + column]);
    }
    const scores = tv.getByRole('table', { name: 'Human games' });
    await expect(scores.getByRole('rowheader')).toHaveCount(2);
    for (const size of tvSizes) {
        await tv.setViewportSize(size);
        await expect(tv.getByRole('group', { name: 'Four in a Row board' })).toBeInViewport({ ratio: 1 });
        await expect(scores).toBeInViewport({ ratio: 1 });
    }
    for (const player of [host, guest]) {
        await expect(player.getByRole('button', { name: 'Back to lobby' })).toBeVisible();
        await expect(player.getByRole('button', offer)).toBeVisible();
    }
    await expect(tv.getByRole('button', offer)).toBeHidden();
    await Promise.all([tv.close(), guest.close()]);
});

test('a paired TV follows two full tables across reconnection and rotation without joining', async ({ browser, page: host }) => {
    test.setTimeout(120000);
    await createGameNight(host, 2);
    const invitation = await copyInvitation(host);
    const players = [];
    for (const name of ['Bea', 'Cam', 'Dani', 'Eli']) {
        const player = await browser.newPage();
        await admit(player, invitation, name);
        await takeSeat(player);
        players.push(player);
    }
    const [bea, , dani] = players;
    const finn = await browser.newPage();
    await admit(finn, invitation, 'Finn');
    await finn.getByRole('button', { name: 'Play next' }).click();
    await expect(finn.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    const roster = host.getByRole('list', { name: 'Participants' }).getByRole('listitem');
    await expect(roster).toHaveCount(6);
    const tv = await browser.newPage();
    await pairDisplay(tv, host);
    const first = tv.getByRole('region', { name: 'Table 1', exact: true });
    const second = tv.getByRole('region', { name: 'Table 2', exact: true });
    await expect(first.getByRole('button', { name: 'c3 red' })).toBeDisabled();
    await expect(second.getByRole('button', { name: 'a3 red' })).toBeDisabled();
    for (const size of tvSizes) {
        await tv.setViewportSize(size);
        for (const board of [first, second]) {
            await expect(board.getByRole('group', { name: 'Checkers board' })).toBeInViewport({ ratio: 1 });
        }
    }
    await expect(tv.getByRole('button', { name: /Play next|Release table|Take seat|Close Game Night|Copy link/ }))
        .toHaveCount(0);
    await host.getByRole('button', { name: 'Refresh participants' }).click();
    await expect(roster).toHaveCount(6);
    await tv.context().setOffline(true);
    await expect(tv.getByText('Connection lost · reconnecting')).toBeVisible();
    await play(bea, ['c3', 'd4']);
    await play(dani, ['a3', 'b4']);
    await tv.context().setOffline(false);
    await expect(first.getByRole('button', { name: 'd4 red' })).toBeDisabled();
    await expect(second.getByRole('button', { name: 'b4 red' })).toBeDisabled();

    const table = host.getByRole('region', { name: 'Table 1', exact: true });
    await table.getByRole('button', { name: 'Release table' }).click();
    await table.getByRole('button', { name: 'Confirm release' }).click();
    await expect(first.getByRole('group', { name: 'Checkers board' })).toBeHidden();
    await expect(finn.getByText('Your seat is ready at Table 1')).toBeVisible();
    await finn.getByRole('button', { name: 'Take seat' }).click();
    await takeSeat(bea);
    await expect(first.getByRole('button', { name: 'c3 red' })).toBeDisabled();
    await expect(second.getByRole('button', { name: 'b4 red' })).toBeDisabled();
    await tv.reload();
    await expect(second.getByRole('button', { name: 'b4 red' })).toBeDisabled();
    await host.getByRole('button', { name: 'Disconnect TV' }).click();
    await expect(tv.getByText('Display disconnected')).toBeVisible();
    await expect(tv.getByRole('region', { name: 'TV view' })).toHaveCount(0);
    await Promise.all([tv, finn, ...players].map((page) => page.close()));
});

test('the paired display receives only public Battleship waters', async ({ browser, page: host }) => {
    test.setTimeout(60000);
    await createGameNight(host, 1, 'battleship');
    const guest = await browser.newPage();
    await openInvitation(guest, await copyInvitation(host));
    await join(guest, 'Bea');
    const tv = await browser.newPage();
    const messages: string[] = [];
    tv.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname === '/table-display') {
            socket.on('framereceived', (frame) => messages.push(String(frame.payload)));
        }
    });
    await pairDisplay(tv, host);
    await takeSeat(host);
    await takeSeat(guest);
    await deployFleet(host);
    await deployFleet(guest);
    await host.getByRole('button', { name: 'Fire A1', exact: true }).click();
    await expect(tv.getByRole('group', { name: 'Navy shots' }).getByRole('button', { name: /^A1 (Hit|Miss)/ }))
        .toBeDisabled();
    expect(messages.some((message) => message.includes('"shots"'))).toBe(true);
    expect(messages.some((message) => /"(fleets?|authorization|principalId|sessionId|invite)"/.test(message))).toBe(
        false
    );
    await Promise.all([tv.close(), guest.close()]);
});
