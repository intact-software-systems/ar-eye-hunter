import { expect, test, type Page } from '@playwright/test';
import { play, readInvitationQr, reconnect, startTable } from '../players.ts';

async function remember(page: Page) {
    await page.getByText('Remember opponent on this device').click();
    await page.getByLabel('Name on this device').fill('Robin');
    await page.getByRole('button', { name: 'Remember', exact: true }).click();
    await expect(page.getByText('Remembered Robin')).toBeVisible();
}

async function rememberAfterCheckers(host: Page, guest: Page) {
    await startTable(host, guest);
    await expect(host.getByText('Remember opponent on this device')).toHaveCount(0);
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByRole('button', { name: 'Confirm resignation' }).click();
    await remember(host);
}

test('Remember an opponent, choose a fresh game, decline then accept after reload', async ({ browser }) => {
    test.setTimeout(130000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await rememberAfterCheckers(host, guest);
    for (const page of [guest, host]) {
        await page.getByRole('button', { name: 'Game library' }).click();
        await page.reload();
        if (page === host) {
            await expect(page.getByRole('button', { name: 'Continue Checkers with Robin' })).toBeVisible();
        }
        await page.getByRole('button', { name: 'Play with friends' }).click();
    }
    await expect(guest.getByText('Robin')).toHaveCount(0);
    for (const choice of ['Decline', 'Accept']) {
        await host.getByLabel('Game to invite Robin to').selectOption({ label: 'Reversi' });
        await host.getByRole('button', { name: 'Invite Robin' }).click();
        await expect(host.getByText('Waiting for Robin')).toBeVisible();
        await guest.reload();
        await guest.getByRole('button', { name: 'Play with friends' }).click();
        await expect(guest.getByText(/invited you to Reversi/)).toBeVisible();
        await guest.getByRole('button', { name: choice, exact: true }).click();
        if (choice === 'Decline') {
            await expect(host.getByText('Invitation declined.')).toBeVisible();
        }
    }
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Ready' }).click();
    }
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    const moves = 'e6 f6 g6 e7 e8 g7 g8 d8 c3 g5 c8 e3 e2 d6 c6 h4'.split(' ');
    for (const [index, square] of moves.entries()) {
        await play(index % 2 && square !== 'h4' ? guest : host, [square]);
    }
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(host.getByText('You won')).toBeVisible();
    await Promise.all([host.close(), guest.close()]);
});

test('Remember a private opponent, cancel, recover a fresh battle and forget', async ({ browser }) => {
    test.setTimeout(110000);
    const { startParty } = await import('../start-party.ts');
    const [host, guest] = await startParty(browser, /Battleship/, 2);
    await host.getByRole('button', { name: 'Resign', exact: true }).click();
    await host.getByRole('button', { name: 'Confirm resignation' }).click();
    await remember(guest);
    for (const page of [guest, host]) {
        await page.getByRole('button', { name: 'Game library' }).click();
        await page.getByRole('button', { name: 'Play with friends' }).click();
    }
    for (const cancel of [true, false]) {
        await guest.getByLabel('Game to invite Robin to').selectOption({ label: 'Battleship' });
        await guest.getByRole('button', { name: 'Invite Robin' }).click();
        await expect(host.getByText(/invited you to Battleship/)).toBeVisible({ timeout: 15000 });
        if (cancel) {
            await guest.getByRole('button', { name: 'Cancel invitation' }).click();
            await expect(host.getByText(/invited you to Battleship/)).toHaveCount(0);
        }
    }
    await host.getByRole('button', { name: 'Accept', exact: true }).click();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Ready' }).click();
    }
    await guest.getByRole('button', { name: 'Deploy fleet' }).click();
    await expect(host.getByRole('listitem')).toHaveText('Navy deployed');
    await reconnect(host);
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(host.getByRole('listitem')).toHaveText('Navy deployed');
    await guest.getByRole('button', { name: 'Game library' }).click();
    await guest.getByRole('button', { name: 'Play with friends' }).click();
    await guest.getByRole('button', { name: 'Forget Robin' }).click();
    await expect(guest.getByRole('button', { name: 'Invite Robin' })).toHaveCount(0);
    await Promise.all([host.close(), guest.close()]);
});

test('An unavailable invitation keeps the selected game for the QR table', async ({ browser }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await rememberAfterCheckers(host, guest);
    await host.getByRole('button', { name: 'Game library' }).click();
    await host.routeWebSocket('**/table-offers', (socket) => {
        socket.onMessage(() => socket.send(JSON.stringify({ state: 'unavailable', offers: [] })));
    });
    await host.getByRole('button', { name: 'Play with friends' }).click();
    await host.getByLabel('Game to invite Robin to').selectOption({ label: 'Reversi' });
    await host.getByRole('button', { name: 'Invite Robin' }).click();
    await expect(host.getByText('Invitation unavailable. Share a QR table instead.')).toBeVisible();
    await host.getByRole('button', { name: 'Create QR table' }).click();
    const link = await readInvitationQr(host);
    expect(new URL(link).searchParams.get('game')).toBe('reversi');
    await Promise.all([host.close(), guest.close()]);
});

test('A returning opponent can accept Go directly and take White', async ({ browser }) => {
    test.setTimeout(65000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await rememberAfterCheckers(host, guest);
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Game library' }).click();
        await page.getByRole('button', { name: 'Play with friends' }).click();
    }
    await host.getByLabel('Game to invite Robin to').selectOption({ label: '9×9 Go' });
    await host.getByRole('button', { name: 'Invite Robin' }).click();
    await expect(guest.getByText(/invited you to 9×9 Go/)).toBeVisible();
    await guest.getByRole('button', { name: 'Accept', exact: true }).click();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Ready' }).click();
    }
    await host.getByLabel('D4, empty').click();
    await guest.getByLabel('F6, empty').click();
    await expect(host.getByLabel('F6, White')).toBeVisible();
    await Promise.all([host.close(), guest.close()]);
});
