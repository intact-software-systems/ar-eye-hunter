import { expect, type Page } from '@playwright/test';

import { pairDisplay } from '../game-night/pair-display.ts';

export async function startStationFinal(host: Page, tablet: Page, tv: Page) {
    await pairDisplay(tv, host);
    await host.getByRole('button', { name: 'Tournament Night' }).click();
    await host.getByRole('button', { name: 'Open registration' }).click();
    await host.getByLabel('Tournament format').selectOption('winner-stays');
    await addPlayers(host, ['Ari', 'Bo']);
    await connectTablet(host, tablet);
    await host.getByRole('button', { name: 'Lock draw' }).click();
    await host.getByLabel('TV view').selectOption('1');
    await host.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
    await readyTablet(tablet);
}

export async function addPlayers(host: Page, names: readonly string[]) {
    const entry = host.getByLabel('Player without a device');
    for (const name of names) {
        await entry.fill(name);
        await host.getByRole('button', { name: 'Add player', exact: true }).click();
        await expect(host.getByRole('list', { name: 'Entrants' })).toContainText(name);
    }
}

export async function connectTablet(host: Page, tablet: Page, station: 1 | 2 = 1) {
    await tablet.goto('/');
    await tablet.getByRole('button', { name: 'Shared station' }).click();
    const pairing = host.getByRole('button', { name: 'Pair station' });
    if (await pairing.getAttribute('aria-expanded') === 'false') {
        await pairing.click();
    }
    await host.getByLabel('Station number').selectOption(String(station));
    const code = await tablet.getByRole('region', { name: 'Station code' }).innerText();
    await host.getByLabel('Station code').fill(code);
    await host.getByRole('button', { name: 'Connect station', exact: true }).click();
    await expect(tablet.getByText('Waiting for a pairing')).toBeVisible();
}

export async function readyTablet(tablet: Page) {
    for (const seat of [1, 2]) {
        await tablet.getByRole('button', { name: 'Ready · Seat ' + seat }).click();
    }
}

export async function finishBoard(first: Page, second: Page, winner: 1 | 2) {
    const columns = winner === 1 ? [1, 5, 2, 5, 3, 5, 4] : [5, 1, 5, 2, 5, 3, 6, 4];
    const seats = [first, second].map((player) =>
        first === second ? player : player.getByRole('region', { name: 'Table 1', exact: true })
    );
    for (const [index, column] of columns.entries()) {
        const table = seats[index % 2];
        await table.getByRole('button', { name: new RegExp('^Column ' + column + ' ') }).click();
        if (index + 1 < columns.length) {
            await expect(table.getByText('to move · Seat ' + (index % 2 ? 1 : 2), { exact: false })).toBeVisible();
        }
    }

    const result = winner === 1 ? 'Red won' : 'Gold won';
    await expect(seats[0].getByText(result, { exact: true })).toBeVisible();
    const board = seats[0].getByRole('group', { name: 'Four in a Row board' });
    await expect(board.getByRole('button', { disabled: true })).toHaveCount(7);
}

export async function playAtStation(
    host: Page,
    tablet: Page,
    match: { readonly slot: number; readonly winner: 1 | 2; }
) {
    await host.getByRole('button', { name: 'Call match ' + match.slot + ' · Station 1' }).click();
    await expect(tablet.getByRole('button', { name: 'Ready · Seat 1' })).toBeVisible();
    await expect(tablet.getByRole('group', { name: /board$/i })).toHaveCount(0);
    await readyTablet(tablet);
    await finishBoard(tablet, tablet, match.winner);
}
