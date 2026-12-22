import { randomUUID } from 'node:crypto';

import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { Invitation } from '../src/table-room.ts';

async function register(page: Page) {
    await page.getByLabel('Username').fill('table' + randomUUID().replaceAll('-', '').slice(0, 12));
    await page.getByLabel('Password').fill(randomUUID() + 'Ab7!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(/Signed in as/)).toBeVisible({ timeout: 15000 });
}

async function play(page: Page, path: string[]) {
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 15000 });
    for (const square of path) {
        await page.getByRole('button', { name: new RegExp('^' + square + ' ') }).click();
    }
}

async function readBoard(page: Page) {
    const squares = page.getByRole('group', { name: 'Checkers board' }).getByRole('button');
    await expect(squares).toHaveCount(64);
    return squares.evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label')?.replace(/ available$/, '')).sort()
    );
}

const opening = [['a3', 'b4'], ['b6', 'a5'], ['b2', 'a3'], ['a7', 'b6'], ['b4', 'c5']];

async function createInvitation(host: Page, title: RegExp): Promise<Invitation> {
    await host.goto('/');
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    await register(host);
    await expect(host.getByRole('heading', { name: title })).toBeVisible();
    await host.getByRole('button', { name: 'Create table' }).click();
    await expect(host.getByRole('heading', { name: 'Share with one friend' })).toBeVisible();
    const link = await host.getByLabel('Table link').inputValue();
    const code = await host.getByLabel('Join code').inputValue();
    expect(link.includes(code)).toBe(false);
    return { link, code };
}

async function startTable(host: Page, guest: Page, title = /Checkers/): Promise<Invitation> {
    const { link, code } = await createInvitation(host, title);
    await host.getByRole('button', { name: 'Ready' }).click();
    await guest.goto(link);
    await register(guest);
    await expect.soft(guest.getByText(/host.*cheat/i)).toBeVisible({ timeout: 1000 });
    const join = guest.getByRole('button', { name: 'Join table' });
    await guest.getByLabel('Join code').fill('wrongcode');
    await join.click();
    await expect(guest.getByRole('alert')).toBeVisible();
    await guest.getByLabel('Join code').fill(code);
    await join.click();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled();
    await expect.soft(guest.getByRole('heading', { name: title })).toBeVisible({ timeout: 1000 });
    await expect.soft(guest.getByText('How to play')).toBeVisible({ timeout: 1000 });
    await guest.getByRole('button', { name: 'Ready' }).click();
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 20000 });
    return { link, code };
}

async function playOpening(host: Page, guest: Page) {
    for (const [i, path] of opening.entries()) {
        await play(i % 2 ? guest : host, path);
        for (const page of [host, guest]) {
            await expect(page.getByRole('listitem')).toHaveCount(i + 1, { timeout: 10000 });
        }
    }
}

test('resigning during a multi-jump restores the last accepted board', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await playOpening(host, guest);
    const accepted = await readBoard(host);
    await play(guest, ['b6', 'd4']);
    await expect(guest.getByRole('button', { name: 'd4 ivory' })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'b2 empty available' })).toBeVisible();
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByText('Confirm resignation').click();
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(host.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveText(opening.map((path) => path.join('–')));
        expect.soft(await readBoard(page)).toEqual(accepted);
        const board = page.getByRole('group', { name: 'Checkers board' });
        expect.soft(
            await board.getByRole('button').evaluateAll((buttons) =>
                buttons.some((square) => getComputedStyle(square, '::after').borderTopWidth !== '0px')
            )
        ).toBe(false);
    }
    await guest.close();
    await host.close();
});

test('two accounts share complete turns, recover and rematch', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const { link, code } = await startTable(host, guest);
    const third = await browser.newPage();
    await third.goto('/');
    await third.getByRole('button', { name: 'Join with code' }).click();
    await register(third);
    await third.getByLabel('Table link').fill(link);
    await third.getByLabel('Join code').fill(code);
    await third.getByRole('button', { name: 'Join table' }).click();
    await expect(third.getByRole('alert')).toBeVisible();
    await third.close();
    await guest.addStyleTag({ content: 'ol { max-height: 40px }' });
    await playOpening(host, guest);
    const jump = ['b6', 'd4', 'b2'];
    await play(guest, jump);
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveCount(6, { timeout: 10000 });
    }
    const history = guest.getByRole('list');
    await expect.poll(() => history.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
    await history.evaluate((list) => {
        list.scrollTop = 0;
    });
    await guest.context().setOffline(true);
    await expect(guest.getByText(/Reconnecting/).first()).toBeVisible();
    expect.soft(await history.evaluate((list) => list.scrollTop)).toBe(0);
    await guest.context().setOffline(false);
    await guest.getByRole('button', { name: 'Reconnect' }).click();
    for (const page of [host, guest]) {
        await expect(page.getByRole('button', { name: /^b2 ivory/ })).toHaveCount(1);
        await expect(page.getByRole('listitem')).toHaveText([...opening, jump].map((path) => path.join('–')));
    }
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible({ timeout: 20000 });
    expect(await readBoard(guest)).toEqual(await readBoard(host));
    await host.getByRole('button', { name: 'Resign', exact: true }).click();
    await host.getByText('Confirm resignation').click();
    await expect(guest.getByText('You won')).toBeVisible();
    await expect(host.getByText('You lost')).toBeVisible();
    for (const page of [host, guest]) {
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await play(guest, ['a3', 'b4']);
    await expect(host.getByRole('listitem')).toHaveText(['a3–b4']);
    let guestDepartures = 0;
    guest.on('request', (request) => {
        if (
            request.method() === 'POST' &&
            /\/groups\/[^/]+\/sessions\/[^/]+\/disconnect\/requests\//.test(new URL(request.url()).pathname)
        ) {
            guestDepartures++;
        }
    });
    await guest.setViewportSize({ width: 390, height: 844 });
    await host.getByRole('button', { name: 'Game library' }).click();
    const status = guest.getByRole('status');
    await expect(status).toContainText(/host is gone.*create a new game/i, { timeout: 25000 });
    const ink = await guest.getByRole('heading').evaluate((heading) => getComputedStyle(heading).color);
    expect(ink).not.toBe(await guest.evaluate(() => getComputedStyle(document.documentElement).backgroundColor));
    await expect.soft(status).toHaveCSS('color', ink);
    await expect.poll(() => guestDepartures).toBe(1);
    await guest.getByRole('button', { name: /Game library/ }).click();
    await guest.getByRole('button', { name: 'Join with code' }).click();
    await expect(guest.getByText(/Signed in as/)).toBeVisible();
    expect(guestDepartures).toBe(1);
    await guest.close();
    await host.close();
});

test('one browser session cannot take both sides or join the same table twice', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Checkers/ }).click();
    await page.getByRole('button', { name: 'Friend' }).click();
    await register(page);
    await page.getByRole('button', { name: 'Create table' }).click();
    await expect(page.getByText('Share with one friend')).toBeVisible();
    const other = await page.context().newPage();
    await other.goto(await page.getByLabel('Table link').inputValue());
    await expect(other.getByText(/Signed in as|already open/)).toBeVisible();
    if (await other.getByText(/Signed in as/).isVisible()) {
        await other.getByLabel('Join code').fill(await page.getByLabel('Join code').inputValue());
        await other.getByRole('button', { name: 'Join table' }).click();
    }
    await expect(other.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ready' })).toBeEnabled();
    await page.getByRole('button', { name: 'Game library' }).click();
    await other.getByRole('button', { name: 'Game library' }).click();
    await other.getByRole('button', { name: 'Join with code' }).click();
    await expect(other.getByText(/Signed in as/)).toBeVisible();
});

test('a guest Morris mill survives idle synchronization and is discarded on resignation', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Morris/);
    await play(host, ['b2']);
    await play(guest, ['d7']);
    await play(host, ['a7']);
    await play(guest, ['d5']);
    await play(host, ['a1']);
    await play(guest, ['d6']);
    await expect(guest.getByText('Mill! Remove a stone')).toBeVisible();
    const board = guest.getByRole('group', { name: /Morris board/ });
    await expect(board.getByText('d', { exact: true })).toBeVisible({ timeout: 1000 });
    await expect(board.getByText('6', { exact: true })).toBeVisible({ timeout: 1000 });

    // Leave the choice open across the guest's five-second idle snapshot request.
    await guest.waitForTimeout(6500);
    await expect(guest.getByRole('button', { name: 'a7 Ivory available' })).toBeVisible({ timeout: 1000 });
    await expect(guest.getByRole('button', { name: 'd6 Onyx' })).toBeVisible();
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByText('Confirm resignation').click();
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(host.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('button', { name: 'd6 empty', exact: true })).toBeDisabled();
        await expect(page.getByText('Onyx 7')).toBeVisible();
        await expect(page.getByRole('listitem')).toHaveText(['b2', 'd7', 'a7', 'd5', 'a1']);
    }
    await guest.close();
    await host.close();
});

test('two Morris players capture, reconnect, fly, finish and swap sides', async ({ browser }) => {
    test.setTimeout(150000);
    const host = await browser.newPage();
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const { link } = await startTable(host, guest, /Morris/);
    expect(new URL(link).searchParams.get('game')).toBe('nine-mens-morris');
    const moves = [
        'b2',
        'd7',
        'a7',
        'd5',
        'a1',
        'd6×a7',
        'g1',
        'a4',
        'd1×a4',
        'f6',
        'd2',
        'b6×b2',
        'd3×d7',
        'd7×a1',
        'a1×d6',
        'd6×a1',
        'a1×d6',
        'd6×d3',
        'd2–d3',
        'd7–g7',
        'd3–d2',
        'g7–d7×d2',
        'g1–f4',
        'd7–a7',
        'f4–g1×a7',
        'f6–f4',
        'g1–b4',
        'f4–f6×a1'
    ];
    for (const [i, move] of moves.entries()) {
        const player = i % 2 ? guest : host;
        const [motion, remove] = move.split('×');
        await play(player, motion.split('–'));
        if (remove) {
            await expect(player.getByText('Mill! Remove a stone')).toBeVisible();
            await expect(player.getByRole('listitem')).toHaveCount(i);
            const stone = player.getByRole('button', { name: new RegExp('^' + remove + ' ') });
            if (player === guest) {
                await stone.tap();
            }
            else {
                await stone.click();
            }
        }
        for (const page of [host, guest]) {
            await expect(page.getByRole('listitem')).toHaveCount(i + 1);
        }
        if (i === 17) {
            await guest.context().setOffline(true);
            await expect(guest.getByText(/Reconnecting/).first()).toBeVisible();
            await guest.context().setOffline(false);
            await guest.getByRole('button', { name: 'Reconnect' }).click();
            await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
        }
    }
    await expect(host.getByText('You lost')).toBeVisible();
    await expect(guest.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveText(moves);
        await page.getByText('Rematch', { exact: true }).click();
    }
    await play(guest, ['d7']);
    await expect(host.getByRole('listitem')).toHaveText(['d7']);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await guest.close();
    await host.close();
});

test('an edited game in a table link is rejected and the original link still works', async ({ browser }) => {
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const [creation, { link, code }] = await Promise.all([
        host.waitForResponse('**/groups/requests/*'),
        createInvitation(host, /Morris/)
    ]);
    const { group } = await creation.json();
    expect(group.metadata.gameId).toBe('nine-mens-morris');
    const edited = new URL(link);
    edited.searchParams.set('game', 'checkers');

    await guest.goto(edited.href);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    const join = guest.getByRole('button', { name: 'Join table' });
    await join.click();
    await expect(guest.getByRole('alert')).toContainText(/different game/i);
    await expect(guest.getByRole('button', { name: 'Ready' })).toHaveCount(0);

    await guest.getByLabel('Table link').fill(link);
    await join.click();
    await expect(guest.getByRole('heading', { name: /Morris/ })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled();
    await guest.close();
    await host.close();
});
