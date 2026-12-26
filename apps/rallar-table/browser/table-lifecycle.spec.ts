import { expect, test } from '@playwright/test';

import {
    createInvitation,
    play,
    register,
    startTable
} from './players.ts';

test('a host two minutes ahead of the server can start Checkers and exchange turns', async ({ browser, page: host }) => {
    await host.addInitScript(() => {
        const now = Date.now;
        Date.now = () => now() + 120_000;
    });
    const guest = await browser.newPage();
    await startTable(host, guest);
    await play(host, ['a3', 'b4']);
    await play(guest, ['b6', 'a5']);
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4', 'b6–a5']);
    await guest.close();
});

test('A ready guest learns when the host closes a table before taking a seat', async ({ browser }) => {
    const host = await browser.newPage();
    const { link, code } = await createInvitation(host, /Ludo/);
    const guest = await browser.newPage();
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click();
    await expect(guest.getByText(/1 of 2 ready/)).toBeVisible();
    await host.getByRole('button', { name: /Game library/ }).click();
    await expect(guest.getByText('The table has closed.')).toBeVisible();
    await guest.getByRole('button', { name: /Game library/ }).click();
    await expect(guest.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await Promise.all([guest.close(), host.close()]);
});
