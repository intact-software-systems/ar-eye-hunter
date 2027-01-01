import { expect, type Page } from '@playwright/test';

import type { NightGame, nightGames } from '../../../src/game-night/round.ts';
import { expectVisitor, takeSeat } from '../guest-lobby.ts';
import { hostParty } from './households.ts';

interface MatchedGame {
    readonly game: NightGame;
    readonly title: typeof nightGames[NightGame];
}

export async function takeMatchedSeats(page: Page, other: Page, { game, title }: MatchedGame) {
    await hostParty(page, 'Blue house', '192.0.2.11');
    const games = page.getByRole('combobox', { name: 'Match game' });
    await expect(games).toHaveValue('checkers');
    await hostParty(other, 'Red house', '192.0.2.12');

    await games.selectOption({ label: title });
    await page.getByRole('button', { name: 'Find another party' }).click();
    await expect(page.getByText(new RegExp('Searching for another party.*' + game))).toBeVisible();
    await page.reload();
    await expect(games).toHaveValue(game);
    await expect(games).toBeDisabled();
    await other.getByLabel('Match game').selectOption({ label: title });
    await other.getByRole('button', { name: 'Find another party' }).click();
    await page.getByRole('button', { name: 'Host matched Game Night' }).click();
    const confirmation = page.getByText(title + ' on two tables');
    await expect(confirmation).toBeVisible();
    await page.reload();
    await expect(confirmation).toBeVisible();
    await expect(page.getByRole('combobox')).toHaveCount(0);

    await page.getByLabel('Display name').fill('Alex');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    for (const host of [page, other]) {
        const invitation = host.getByRole('region', { name: 'Party invitation' });
        await expect(invitation.getByRole('heading')).toHaveText(title);
    }
    await other.getByRole('button', { name: 'Accept invitation' }).click();
    await other.getByLabel('Player name').fill('Bea');
    await other.getByRole('button', { name: 'Join Game Night' }).click();
    await expectVisitor(other, title);
    await expect(page.getByText('Table 2 · ' + title, { exact: true })).toBeVisible();

    await takeSeat(page);
    await expect(page.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(other);
}
