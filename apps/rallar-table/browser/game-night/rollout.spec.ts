import { expect, test } from '@playwright/test';

import { play } from '../players.ts';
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

test('a host can choose a timed game and open two human tables', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    const games = page.getByRole('combobox', { name: 'Game', exact: true });
    await expect(games.getByRole('option')).toHaveText(
        [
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
    );
    await games.selectOption('four-in-a-row');
    await expect(page.getByRole('checkbox', { name: '30 seconds per turn' }))
        .toBeVisible();
    await page.getByRole('checkbox', { name: 'Two tables' }).check();
    await expect(page.getByRole('checkbox', { name: 'Computer at Table 2' }))
        .toBeVisible();
    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: /^Create/ }).click();
    await expect(page.getByRole('region', { name: 'Table 2', exact: true })).toBeVisible();
});

test('a guest can see standings and alert controls, cancel a transfer and take a seat', async ({ browser, page }) => {
    const host = await browser.newPage();
    await createGameNight(host);
    await prepareDevice(page, 'granted');
    await openInvitation(page, await copyInvitation(host));
    await expect(page.getByLabel('Transfer code', { exact: true })).toBeEnabled();
    await join(page, 'Bea');
    await expectVisitor(page);

    await expect(page.getByRole('button', { name: 'TV view' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Evening standings' })).toBeVisible();
    await expect(page.getByText(/Checking table alerts/)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Notify me when my table is ready' }))
        .toBeVisible();

    await page.getByRole('button', { name: 'Play next' }).click();
    await expect(page.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Get transfer code' }))
        .toBeVisible();
    await page.getByRole('button', { name: 'Cancel transfer' }).click();
    await expect(page.getByText('Transfer cancelled.')).toBeVisible();
    await page.getByRole('button', { name: 'Take seat' }).click();
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await host.close();
});

test('party hosts keep Four in a Row through reload, confirmation, invitations and play', async ({ page, browser }) => {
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
    await expect(games).toHaveValue('checkers');
    await expect(games.getByRole('option')).toHaveText(
        [
            'Checkers',
            'Four in a Row',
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
    );
    const other = await browser.newPage();
    try {
        await hostParty(other, 'Red house', '192.0.2.12');
        await games.selectOption('four-in-a-row');
        await find.click();
        await expect(page.getByText(/Searching for another party.*four-in-a-row/)).toBeVisible();
        await page.reload();
        await expect(games).toHaveValue('four-in-a-row');
        await expect(games).toBeDisabled();
        await other.getByLabel('Match game').selectOption('four-in-a-row');
        await other.getByRole('button', { name: 'Find another party' }).click();
        await page.getByRole('button', { name: 'Host matched Game Night' }).click();
        await expect(page.getByText(/Four in a Row on two tables/)).toBeVisible();
        await page.reload();
        await expect(page.getByText(/Four in a Row on two tables/)).toBeVisible();
        await expect(page.getByRole('combobox')).toHaveCount(0);
        await page.getByLabel('Display name').fill('Alex');
        await page.getByRole('button', { name: 'Create', exact: true }).click();
        for (const host of [page, other]) {
            const invitation = host.getByRole('region', { name: 'Party invitation' });
            await expect(invitation.getByRole('heading')).toHaveText('Four in a Row');
        }
        await other.getByRole('button', { name: 'Accept invitation' }).click();
        await other.getByLabel('Player name').fill('Bea');
        await other.getByRole('button', { name: 'Join Game Night' }).click();
        await expectVisitor(other, 'Four in a Row');
        await expect(page.getByText('Table 2 · Four in a Row', { exact: true })).toBeVisible();
        await takeSeat(page);
        await expect(page.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(other);
        await play(page, ['Column 4']);
        await expect(other.getByText('Your turn')).toBeVisible();
        await expect(other.getByRole('button', { name: 'Column 4 Red available' })).toBeEnabled();
        await expect(other.getByRole('timer', { name: 'Turn clock' })).toBeHidden();
        for (let pair = 0; pair < 3; pair++) {
            await play(other, ['Column 5']);
            await play(page, ['Column 4']);
        }
        await expect(page.getByText('You won')).toBeVisible();
        await expect(other.getByText('You lost')).toBeVisible();
        await other.getByRole('button', { name: 'Back to lobby' }).click();
        await expectVisitor(other, 'Four in a Row');
    }
    finally {
        await other.close();
    }
});

test('an interrupted party search keeps its game locked through retry until cancellation', async ({ page }) => {
    test.skip(process.env.TABLE_PARTIES === 'false' || process.env.TABLE_MATCHMAKING === 'false', 'Requires matching');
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
