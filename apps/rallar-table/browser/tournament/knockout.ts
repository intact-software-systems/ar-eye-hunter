import { expect, type Page } from '@playwright/test';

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
    for (const [index, column] of columns.entries()) {
        const player = index % 2 ? second : first;
        const table = first === second ? player : player.getByRole('region', { name: 'Table 1', exact: true });
        await table.getByRole('button', { name: new RegExp('^Column ' + column + ' ') }).click();
        if (index + 1 < columns.length) {
            await expect(table.getByText('to move · Seat ' + (index % 2 ? 1 : 2), { exact: false })).toBeVisible();
        }
    }
}

export async function playAtStation(
    host: Page,
    tablet: Page,
    match: { readonly slot: number; readonly winner: 1 | 2; }
) {
    await host.getByRole('button', { name: 'Call match ' + match.slot + ' · Station 1' }).click();
    await readyTablet(tablet);
    await finishBoard(tablet, tablet, match.winner);
    await expect(tablet.getByText('Waiting for a pairing')).toBeVisible();
    await expect(tablet.getByRole('group', { name: 'Four in a Row board' })).toHaveCount(0);
}
