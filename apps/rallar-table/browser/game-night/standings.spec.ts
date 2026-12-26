import { expect, test, type Page } from '@playwright/test';

import { deployFleet } from '../battleship/deploy-fleet.ts';
import { play } from '../players.ts';
import { copyInvitation, createGameNight, join, openInvitation, releaseTable, takeSeat } from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function watchEvening(host: Page, opponent: Page, tv: Page) {
    const invitation = await copyInvitation(host);
    for (const [page, name] of [[opponent, 'Bea'], [tv, 'Cam']] as const) {
        await openInvitation(page, invitation);
        await join(page, name);
    }
    await tv.getByRole('button', { name: 'TV view', exact: true }).click();
    await expect(tv.getByRole('heading', { name: 'Evening standings' })).toBeVisible();
    for (const name of ['Human games', 'Computer games']) {
        const table = tv.getByRole('table', { name });
        await expect(table.getByRole('columnheader')).toHaveText(['Player', 'Wins', 'Draws', 'Losses']);
        await expect(table.getByRole('cell', { name: 'No results yet' })).toBeVisible();
    }
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(opponent);
    return invitation;
}

async function expectSingleWin(page: Page, winner: string, loser: string) {
    const human = page.getByRole('table', { name: 'Human games' });
    await expect(human.getByRole('row')).toHaveCount(3);
    for (const [name, wins, losses] of [[winner, '1', '0'], [loser, '0', '1']]) {
        const player = page.getByRole('rowheader', { name, exact: true });
        const row = human.getByRole('row').filter({ has: player });
        await expect(row.getByRole('cell')).toHaveText([wins, '0', losses]);
    }
    await expect(page.getByRole('table', { name: 'Computer games' }).getByRole('cell', { name: 'No results yet' }))
        .toBeVisible();
}

test('TV follows table rotation and a completed game counts once across handover and reload', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    const opponent = await browser.newPage();
    const tv = await browser.newPage();
    await createGameNight(host, 1, 'four-in-a-row');
    await watchEvening(host, opponent, tv);
    const winner = await host.getByText(/^Welcome,/).getByText(/^#[A-Z0-9]+$/).innerText();
    const loser = await opponent.getByText(/^#[A-Z0-9]+$/).innerText();
    const table = tv.getByRole('region', { name: 'Table 1', exact: true });
    const board = table.getByRole('group', { name: 'Four in a Row board' });
    await expect(board.getByRole('button', { disabled: true })).toHaveCount(7);
    await expect(
        tv.getByRole('button', {
            name: /Play next|Take seat|Release table|Close Game Night|Offer hosting|Copy link|Leave round/
        })
    ).toHaveCount(0);
    for (const [index, column] of [1, 5, 2, 5, 3, 5, 4].entries()) {
        await play(index % 2 ? opponent : host, ['Column ' + column]);
    }
    await expect(table.getByText('Red won')).toBeVisible();
    await expectSingleWin(tv, winner, loser);
    await opponent.getByRole('button', { name: 'Evening standings' }).click();
    await expectSingleWin(opponent, winner, loser);
    await host.getByRole('button', { name: /Offer hosting to Bea/ }).click();
    await opponent.getByRole('button', { name: 'Accept hosting' }).click();
    await releaseTable(opponent);
    await expect(board).toBeHidden();
    await takeSeat(host);
    await takeSeat(opponent);
    await expect(table.getByText('Red to move')).toBeVisible();
    await tv.getByRole('button', { name: 'Exit TV view' }).click();
    await expect(tv.getByRole('button', { name: 'Play next' })).toBeEnabled();
    await tv.reload();
    await tv.getByRole('button', { name: 'Evening standings' }).click();
    await expectSingleWin(tv, winner, loser);
    await Promise.all([opponent.close(), tv.close()]);
});

test('TV shows both public Battleship boards and excludes interrupted rounds', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    const opponent = await browser.newPage();
    const tv = await browser.newPage({ viewport: { width: 375, height: 745 } });
    const solo = await browser.newPage();
    await createGameNight(host, 'mixed', 'battleship');
    const invitation = await watchEvening(host, opponent, tv);
    await expect(host.getByText('You · Navy')).toBeVisible();
    await openInvitation(solo, invitation);
    await join(solo, 'Dani');
    await solo.getByRole('button', { name: 'Play next' }).click();
    await solo.getByRole('button', { name: 'Play against computer' }).click();
    await deployFleet(host);
    await deployFleet(opponent);
    await deployFleet(solo);
    const human = tv.getByRole('region', { name: 'Table 1', exact: true });
    const computer = tv.getByRole('region', { name: 'Table 2', exact: true });
    for (const table of [human, computer]) {
        await expect(table.getByText('Navy to move')).toBeVisible();
        await expect(table.getByRole('group', { name: 'Navy shots' }).getByRole('button', { disabled: true }))
            .toHaveCount(100);
    }
    await expect(tv.getByRole('button', { name: /Deploy|Shuffle|Fire |Your fleet/ })).toHaveCount(0);
    await expect(tv.getByRole('region', { name: 'TV view' })).not.toContainText(/Alex|Bea|Cam|Dani/);
    expect(await tv.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    await opponent.getByRole('button', { name: 'Leave round' }).click();
    await opponent.getByRole('button', { name: 'Confirm leave' }).click();
    await expect(human.getByText('Round interrupted · no winner')).toBeVisible();
    const first = host.getByRole('region', { name: 'Table 1', exact: true });
    await first.getByRole('button', { name: 'Release table' }).click();
    await first.getByRole('button', { name: 'End interrupted round' }).click();
    await expect(human.getByText('Waiting for players')).toBeVisible();
    await expect(computer.getByText('Navy to move')).toBeVisible();
    await tv.reload();
    await tv.getByRole('button', { name: 'Evening standings' }).click();
    await expect(tv.getByRole('cell', { name: 'No results yet' })).toHaveCount(2);
    await Promise.all([opponent.close(), tv.close(), solo.close()]);
});
