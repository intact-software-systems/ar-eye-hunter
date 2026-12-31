import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { deployFleet } from '../battleship/deploy-fleet.ts';
import { play, readBoard } from '../players.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    join,
    openInvitation,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function fillHumanTable(host: Page, guest: Page, solo: Page) {
    const invitation = await copyInvitation(host);
    for (const [page, name] of [[guest, 'Bea'], [solo, 'Cam']] as const) {
        await openInvitation(page, invitation);
        await join(page, name);
    }
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await expect(guest.getByRole('region', { name: 'Table 1', exact: true }).getByText('2 of 2 seats taken'))
        .toBeVisible();
    await solo.getByRole('button', { name: 'Play next' }).click();
    await expect(solo.getByRole('button', { name: 'Decline' })).toBeEnabled();
    await expect(solo.getByRole('button', { name: 'Take seat' })).toHaveCount(0);
    await expect(solo.getByRole('button', { name: 'Play against computer' })).toBeEnabled();
    return invitation;
}

function moves(page: Page) {
    return page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
}

async function watchComputer(page: Page) {
    const table = page.getByRole('region', { name: 'Table 2', exact: true });
    await expect(table).toContainText(/computer/i);
    await table.getByRole('button', { name: 'Watch', exact: true }).click();
}

test('a guest chooses the computer after the human pair and keeps playing when a waiting watcher returns', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    const guest = await browser.newPage();
    const solo = await browser.newPage();
    const watcher = await browser.newPage();
    await createGameNight(host, 'mixed', 'four-in-a-row');
    const invitation = await fillHumanTable(host, guest, solo);
    await solo.getByRole('button', { name: 'Decline' }).click();
    await solo.getByRole('button', { name: 'Play next' }).click();
    await solo.getByRole('button', { name: 'Play against computer' }).click();
    await play(solo, ['Column 3']);
    await expect(moves(solo)).toHaveCount(2);

    await openInvitation(watcher, invitation);
    await join(watcher, 'Dani');
    await watcher.getByRole('button', { name: 'Play next' }).click();
    await expect(watcher.getByText('Waiting for a seat')).toBeVisible();
    await watchComputer(watcher);
    await expect(moves(watcher)).toHaveCount(2);
    await watcher.reload();
    await watchComputer(watcher);
    const board = 'Four in a Row board';
    await expect(watcher.getByRole('group', { name: board }).getByRole('button', { disabled: true })).toHaveCount(7);
    expect(await readBoard(watcher, board, 7)).toEqual(await readBoard(solo, board, 7));
    await play(solo, ['Column 5']);
    await expect(moves(watcher)).toHaveCount(4);
    await expect(watcher.getByText('Waiting for a seat')).toBeVisible();
    await play(host, ['Column 1']);
    await play(guest, ['Column 4']);
    await expect(moves(host)).toHaveText(['1', '4']);
    await expect(host.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(4);
    await Promise.all([guest.close(), solo.close(), watcher.close()]);
});

test('a Battleship computer deploys and answers shots while the watcher sees only public waters', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    const guest = await browser.newPage();
    const solo = await browser.newPage();
    const watcher = await browser.newPage();
    await createGameNight(host, 'mixed', 'battleship');
    const invitation = await fillHumanTable(host, guest, solo);
    await solo.getByRole('button', { name: 'Play against computer' }).click();
    await openInvitation(watcher, invitation);
    await join(watcher, 'Dani');
    await watchComputer(watcher);
    await expect(watcher.getByText('Deploying fleets')).toBeVisible();
    await deployFleet(solo);
    await expect(moves(watcher)).toHaveText(['Navy deployed', 'Gold deployed']);
    await solo.getByRole('button', { name: 'Fire A1', exact: true }).click();
    await expect(moves(watcher)).toHaveCount(4);
    await expect(watcher.getByRole('button', { name: /Deploy|Shuffle|Fire |Your fleet/ })).toHaveCount(0);
    await expect(watcher.getByRole('group', { name: 'Navy shots' }).getByRole('button', { disabled: true }))
        .toHaveCount(100);
    await Promise.all([guest.close(), solo.close(), watcher.close()]);
});

async function claimSeat(page: Page, game: string, table: number) {
    await page.getByRole('button', { name: 'Play ' + game, exact: true }).click();
    await expect(page.getByText('Your seat is ready at Table ' + table + ' · ' + game)).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
}

async function choose(page: Page, game: string, table: number) {
    await claimSeat(page, game, table);
    await expect(page.getByRole('region', { name: game + ' round' })).toBeVisible();
}

async function startTwoTables(page: Page, secondGame: 'hearts' | 'hex') {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByLabel('Display name').fill('Alex');
    await page.getByLabel('Two tables').check();
    await page.getByLabel('Game at Table 2').selectOption(secondGame);
    await page.getByRole('button', { name: /^Create/ }).click();
}

test('a Checkers host can take a seat at the second table and open Hearts', async ({ page }) => {
    test.setTimeout(90000);
    await startTwoTables(page, 'hearts');
    await claimSeat(page, 'Hearts', 2);
    await expect(page.getByRole('button', { name: 'Open Hearts' })).toBeEnabled();
});

test('Hex fills before Checkers, both reconnect and only a released table changes games', async ({ page, browser }) => {
    test.setTimeout(300000);
    await startTwoTables(page, 'hex');
    const link = await copyInvitation(page);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    const dani = await browser.newPage();
    await admit(bea, link, 'Bea');
    await admit(cam, link, 'Cam');
    await admit(dani, link, 'Dani');
    await choose(bea, 'Hex', 2);
    await expect(bea.getByText('Waiting for opponent')).toBeVisible();
    await choose(cam, 'Hex', 2);
    await expect(cam.getByText('Opponent’s turn')).toBeVisible();
    const waiting = await browser.newPage();
    await admit(waiting, link, 'Eli');
    await waiting.getByRole('button', { name: 'Play Hex' }).click();
    await expect(waiting.getByText('Waiting for a seat · Hex')).toBeVisible();
    await choose(page, 'Checkers', 1);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await choose(dani, 'Checkers', 1);
    await expect(dani.getByText('Opponent’s turn')).toBeVisible();
    await play(bea, ['A1']);
    await play(page, ['c3', 'd4']);
    for (const [player, game] of [[cam, 'Hex'], [dani, 'Checkers']] as const) {
        await expect(player.getByText('Your turn')).toBeVisible();
        await player.reload();
        await expect(player.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible({ timeout: 45000 });
        await player.getByRole('button', { name: 'Resume seat' }).click();
        await expect(player.getByRole('region', { name: game + ' round' })).toBeVisible();
        await expect(player.getByText('Your turn')).toBeVisible();
    }
    await play(cam, ['K1']);
    const second = page.getByRole('region', { name: 'Table 2' });
    await second.getByRole('button', { name: 'Release table' }).click();
    await second.getByLabel('Next game').selectOption('checkers');
    await second.getByRole('button', { name: 'Confirm release' }).click();
    await expect(second.getByText('Table 2 · Checkers')).toBeVisible();
    await expect(bea.getByRole('group', { name: 'Hex board' })).toBeHidden();
    await expect(waiting.getByText('Waiting for a seat · Hex')).toBeVisible();
    await expect(waiting.getByRole('button', { name: 'Change game' })).toHaveCount(0);
    await second.getByRole('button', { name: 'Change game' }).click();
    await second.getByLabel('Next game').selectOption('hex');
    await second.getByRole('button', { name: 'Confirm change' }).click();
    await expect(waiting.getByText('Your seat is ready at Table 2 · Hex')).toBeVisible();
    await waiting.close();
    await play(dani, ['f6', 'e5']);
    await expect(page.getByText('Your turn')).toBeVisible();
});

test('a mixed night keeps the game queue and restores clock choices only for a single game', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await page.getByLabel('Display name').fill('Ana');
    await page.getByRole('combobox', { name: 'Game', exact: true }).selectOption('festival-faces');
    const clock = page.getByLabel('30 seconds per turn');
    await clock.check();
    const two = page.getByLabel('Two tables');
    await two.check();
    const other = page.getByLabel('Game at Table 2');
    await other.selectOption('ridge-lines');
    await expect(clock).toHaveCount(0);
    await two.uncheck();
    await expect(clock).not.toBeChecked();
    await two.check();
    await expect(other).toHaveValue('');
    await other.selectOption('ridge-lines');
    await page.getByRole('button', { name: /^Create/ }).click();
    await choose(page, 'Ridge Lines', 2);
    const first = page.getByRole('region', { name: 'Table 1', exact: true });
    await first.getByRole('button', { name: 'Change game' }).click();
    const next = first.getByLabel('Next game');
    await expect(next.locator('option')).toHaveText(['Festival Faces', 'Ridge Lines']);
    await next.selectOption('ridge-lines');
    await first.getByRole('button', { name: 'Confirm change' }).click();
    await expect(first.getByText('Table 1 · Ridge Lines')).toBeVisible();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
});
