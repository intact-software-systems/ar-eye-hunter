import { expect, test } from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { addPlayers, connectTablet } from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a Black Hole league alternates with Checkers and estimates both games', async ({ page, browser }) => {
    await createGameNight(page, 1, 'black-hole');
    await page.getByRole('button', { name: 'Tournament Night' }).click();
    await page.getByRole('button', { name: 'Open registration' }).click();
    await page.getByLabel('Tournament format').selectOption('round-robin');
    const alternate = page.getByLabel('Alternate games');
    await expect(alternate).toContainText('Black Hole and Checkers');
    await alternate.click();
    await expect(alternate).toBeChecked();
    await addPlayers(page, ['Ari', 'Bo', 'Cal']);
    const tablet = await browser.newPage();
    await connectTablet(page, tablet);
    await expect(page.getByText(/about 35 minutes from start at 10 or 15/)).toBeVisible();
    await page.getByRole('button', { name: 'Lock draw' }).click();
    await expect(page.getByText('Black Hole results')).toBeVisible();
    await expect(page.getByText('Checkers results')).toBeVisible();
    await tablet.close();
});
