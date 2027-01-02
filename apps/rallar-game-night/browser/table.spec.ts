import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { nightGames, type NightGame } from '../../rallar-table/public-description.ts';
import {
    host,
    join,
    returnToNight,
    takeSeat
} from './evening.ts';

async function openTable(page: Page, guest: Page, game: NightGame) {
    const name = nightGames[game];
    await host(page, game);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await takeSeat(page, name);
    await takeSeat(guest, name);
    for (const player of [page, guest]) {
        await player.getByRole('button', { name: 'Open ' + name }).click();
        await expect(player.getByRole('link', { name: 'Return to Game Night' })).toBeVisible();
        expect(new URL(player.url()).pathname).toBe('/table-court/' + game);
    }
    await Promise.race([page, guest].map((player) => player.getByText('Your turn', { exact: true }).waitFor()));
    return await page.getByText('Your turn', { exact: true }).isVisible() ? [page, guest] : [guest, page];
}

test('Four in a Row resumes at the same column and both pages collect one award', async ({ page, browser }) => {
    const guest = await browser.newPage();
    const [red, gold] = await openTable(page, guest, 'four-in-a-row');
    for (const player of [page, guest]) {
        await expect(player.getByText(/Your move did not count/)).toHaveCount(0);
    }
    for (const [index, column] of [1, 5, 2, 5, 3, 5, 4].entries()) {
        const player = index % 2 ? gold : red;
        await expect(player.getByText('Your turn', { exact: true })).toBeVisible();
        if (index === 1) {
            await gold.reload();
            await expect(gold.getByRole('button', { name: 'Column 1 Red available', exact: true })).toBeEnabled();
        }
        await player.getByRole('button', { name: 'Column ' + column }).click();
    }
    for (const player of [page, guest]) {
        await expect(player.getByText('Both players confirmed the result.')).toBeVisible();
    }
    await returnToNight([page, guest]);
    const collect = (player: Page) => player.getByRole('button', { name: 'Collect Four in a Row result' });
    await Promise.all([collect(page).click(), collect(guest).click()]);
    await expect(red.getByText('Evening points · 1', { exact: true })).toBeVisible();
    await expect(gold.getByText('Evening points · 0', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Four in a Row result agreed by the players')).toBeVisible();
    await expect(collect(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Release Four in a Row' }).click();
    await expect(guest.getByText('0 of 2 seats taken')).toBeVisible();
    await guest.close();
});

test('a private fleet stays off the event move list and abandonment clears both seats', async ({ page, browser }) => {
    const guest = await browser.newPage();
    let appends = 0;
    for (const player of [page, guest]) {
        player.on('request', (request) => {
            if (
                request.method() === 'POST' && request.url().includes('/move-list/') &&
                request.postData()?.includes('"append"')
            ) {
                appends++;
            }
        });
    }
    const [first, second] = await openTable(page, guest, 'battleship');
    await expect(first.getByRole('button', { name: 'Deploy fleet' })).toBeEnabled();
    const opening = appends;
    expect(opening).toBeGreaterThan(0);
    await first.getByRole('button', { name: 'Deploy fleet' }).click();
    await expect(second.getByRole('button', { name: 'Deploy fleet' })).toBeEnabled();
    expect(appends).toBe(opening);
    await returnToNight([page, guest]);
    await page.getByRole('button', { name: 'Abandon Battleship' }).click();
    await page.getByRole('button', { name: 'Confirm abandonment' }).click();
    await expect(guest.getByText('0 of 2 seats taken')).toBeVisible();
    await expect(page.getByText(/Evening points/)).toHaveCount(0);
    await guest.close();
});
