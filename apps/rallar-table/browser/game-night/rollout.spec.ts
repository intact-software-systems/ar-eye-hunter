import { expect, test } from '@playwright/test';

import { prepareDevice } from './alerts/prepare-device.ts';
import { hostParty } from './gathering/households.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a host can still offer two human tables when creation choices are rolled back independently', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    const games = page.getByRole('combobox', { name: 'Game', exact: true });
    const extra = process.env.VITE_TABLE_EXTRA_GAMES !== 'false';
    await expect(games.getByRole('option')).toHaveText(
        extra
            ? [
                'Checkers',
                'Battleship',
                'Black Hole',
                'Stigespill Classic',
                'Mist Patrol',
                'Signal Runs',
                'Harbor Tiles',
                'Sugoroku',
                'Stigespill Tactical',
                'Festival Faces',
                'Ridge Lines',
                'Night Market',
                'Waypoints',
                'Lantern Case',
                'Word Ferries',
                'Hex',
                'Reversi',
                'Four in a Row'
            ]
            : ['Checkers', 'Battleship']
    );
    if (extra) {
        await games.selectOption('four-in-a-row');
        await expect(page.getByRole('checkbox', { name: '30 seconds per turn' }))
            .toHaveCount(process.env.VITE_TABLE_CLOCK === 'false' ? 0 : 1);
    }
    await page.getByRole('checkbox', { name: 'Two tables' }).check();
    await expect(page.getByRole('checkbox', { name: 'Computer at Table 2' }))
        .toHaveCount(process.env.VITE_TABLE_MIXED === 'false' ? 0 : 1);
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: /^Create/ }).click();
    await expect(page.getByRole('region', { name: 'Table 2', exact: true })).toBeVisible();
});

test('rolling back guest options preserves transfer recovery and explicit seating', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await prepareDevice(page, 'granted');
    await openInvitation(page, await copyInvitation(host));
    await expect(page.getByLabel('Transfer code', { exact: true })).toBeEnabled();
    await join(page, 'Bea');
    await expectVisitor(page);

    const standings = process.env.VITE_TABLE_STANDINGS === 'false' ? 0 : 1;
    await expect(page.getByRole('button', { name: 'TV view' })).toHaveCount(standings);
    await expect(page.getByRole('button', { name: 'Evening standings' })).toHaveCount(standings);
    await expect(page.getByText(/Checking table alerts/)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Notify me when my table is ready' }))
        .toHaveCount(process.env.VITE_TABLE_ALERTS === 'false' ? 0 : 1);

    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Get transfer code' }))
        .toHaveCount(process.env.VITE_TABLE_TRANSFER === 'false' ? 0 : 1);
    await page.getByRole('button', { name: 'Cancel transfer' }).click();
    await expect(page.getByText('Transfer cancelled.')).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await host.close();
});

test('party hosts search for the same game and keep it through confirmation and play', async ({ page, browser }) => {
    test.setTimeout(120000);
    test.skip(process.env.TABLE_PARTIES === 'false', 'Requires parties');
    await hostParty(page, 'Blue house', '192.0.2.11');
    const games = page.getByRole('combobox', { name: 'Match game' });
    const find = page.getByRole('button', { name: 'Find another party' });
    if (process.env.TABLE_MATCHMAKING === 'false') {
        await expect(find).toHaveCount(0);
        await expect(games).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Host Game Night' })).toBeEnabled();
        return;
    }
    const extra = process.env.VITE_TABLE_EXTRA_GAMES !== 'false';
    await expect(games.getByRole('option')).toHaveText(
        extra
            ? [
                'Checkers',
                'Black Hole',
                'Stigespill Classic',
                'Mist Patrol',
                'Signal Runs',
                'Harbor Tiles',
                'Sugoroku',
                'Stigespill Tactical',
                'Festival Faces',
                'Ridge Lines',
                'Night Market',
                'Waypoints',
                'Lantern Case',
                'Word Ferries'
            ]
            : ['Checkers']
    );
    if (!extra) {
        await find.click();
        await expect(page.getByText(/Searching for another party.*checkers/)).toBeVisible();
        await page.getByRole('button', { name: 'Cancel search' }).click();
        await expect(find).toBeEnabled();
        return;
    }

    const other = await browser.newPage();
    try {
        await hostParty(other, 'Red house', '192.0.2.12');
        await games.selectOption('black-hole');
        await find.click();
        await expect(page.getByText(/Searching for another party.*black-hole/)).toBeVisible();
        await page.reload();
        await expect(games).toHaveValue('black-hole');
        await other.getByLabel('Match game').selectOption('black-hole');
        await other.getByRole('button', { name: 'Find another party' }).click();
        await page.getByRole('button', { name: 'Host matched Game Night' }).click();
        await expect(page.getByText(/Black Hole on two tables/)).toBeVisible();
        await page.reload();
        await expect(page.getByText(/Black Hole on two tables/)).toBeVisible();
        await expect(page.getByRole('combobox')).toHaveCount(0);
        await page.getByLabel('Display name').fill('Alex');
        await page.getByRole('button', { name: 'Create', exact: true }).click();
        for (const host of [page, other]) {
            const invitation = host.getByRole('region', { name: 'Party invitation' });
            await expect(invitation.getByRole('heading')).toHaveText('Black Hole');
        }
        await other.getByRole('button', { name: 'Accept invitation' }).click();
        await other.getByLabel('Player name').fill('Bea');
        await other.getByRole('button', { name: 'Join Game Night' }).click();
        await expectVisitor(other, 'Black Hole');
        await expect(page.getByText('Table 2 · Black Hole', { exact: true })).toBeVisible();
        await takeSeat(page);
        await takeSeat(other);
        await page.getByRole('button', { name: 'A1 empty available' }).click();
        await expect(other.getByText('Your turn')).toBeVisible();
        await expect(other.getByRole('group', { name: 'Black Hole board' })).toBeVisible();
    }
    finally {
        await other.close();
    }
});

test('an interrupted party search keeps its game locked through retry until cancellation', async ({ page }) => {
    test.skip(process.env.TABLE_PARTIES === 'false' || process.env.TABLE_MATCHMAKING === 'false', 'Requires matching');
    test.skip(process.env.VITE_TABLE_EXTRA_GAMES === 'false', 'Requires a choice of games');
    await hostParty(page, 'Green house', '192.0.2.13');
    const games = page.getByRole('combobox', { name: 'Match game' });
    await games.selectOption('black-hole');

    const matchmaking = '**/api/matchmaking/**';
    const interruption = Promise.withResolvers<void>();
    await page.route(matchmaking, async (route) => {
        if (route.request().method() !== 'POST') {
            return route.continue();
        }
        await interruption.promise;
        await route.abort();
    });
    await page.getByRole('button', { name: 'Find another party' }).click();
    await expect(page.getByText(/Updating your search/)).toBeVisible();
    expect.soft(await games.isDisabled(), 'start in progress').toBe(true);
    interruption.resolve();

    const retry = page.getByRole('button', { name: 'Retry matchmaking request' });
    await expect(retry).toBeEnabled();
    expect.soft(await games.isDisabled(), 'waiting for retry').toBe(true);
    await page.unroute(matchmaking);
    await retry.click();
    await expect(page.getByText(/Searching for another party.*black-hole/)).toBeVisible();
    await expect(games).toBeDisabled();
    await page.getByRole('button', { name: 'Cancel search' }).click();
    await games.selectOption('checkers');
    await expect(games).toHaveValue('checkers');
});
