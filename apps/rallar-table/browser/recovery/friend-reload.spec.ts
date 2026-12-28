import { expect, test } from '@playwright/test';

import { createInvitation, play, register, startTable } from '../players.ts';

test('friends keep the same Four in a Row match when the guest and then the host reload', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Four in a Row/);

    await play(host, ['Column 4']);
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await guest.reload();
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await play(guest, ['Column 3']);

    await expect(host.getByRole('listitem')).toHaveText(['4', '3']);
    await host.reload();
    await expect(host.getByRole('listitem')).toHaveText(['4', '3']);
    await play(host, ['Column 5']);

    for (const player of [host, guest]) {
        await expect(player.getByRole('listitem')).toHaveText(['4', '3', '5']);
    }
    await host.getByRole('button', { name: 'Game library' }).click();
    const library = host.getByRole('heading', { name: 'Game library' });
    await expect(library).toBeVisible();
    await host.reload();
    await expect(library).toBeVisible();

    await guest.close();
    await host.close();
});

test('friends wait for table admission before the first playable turn', async ({ browser }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const release = Promise.withResolvers<void>();
    const updates = [host, guest].map(async (player) => {
        const arrived = Promise.withResolvers<void>();
        await player.routeWebSocket('**/table-play', (socket) => {
            const referee = socket.connectToServer();
            referee.onMessage(async (message) => {
                arrived.resolve();
                await release.promise;
                socket.send(message);
            });
        });
        await arrived.promise;
    });
    const { link, code } = await createInvitation(host, /Four in a Row/);
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click();
    await host.getByRole('button', { name: 'Ready' }).click();
    await Promise.all(updates);
    try {
        for (const player of [host, guest]) {
            const waiting = player.getByText('Connecting to table…', { exact: true });
            const turn = player.getByText(/^(Your turn|Friend’s turn)$/);
            await expect(waiting.or(turn)).toHaveText('Connecting to table…');
        }
    }
    finally {
        release.resolve();
    }
    await play(host, ['Column 4']);
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await guest.close();
    await host.close();
});
