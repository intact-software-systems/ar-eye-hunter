import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    play,
    reconnect,
    startTable
} from '../players.ts';
import { startParty } from '../start-party.ts';

async function finish(page: Page) {
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
}

async function suggest(page: Page, title: string, referee: 'host' | 'server' = 'host') {
    await page.getByRole('button', { name: 'Choose another game' }).click();
    if (referee === 'server') {
        await page.getByRole('combobox', { name: /^Referee/ }).selectOption(referee);
    }
    await page.getByRole('button', { name: 'Suggest ' + title, exact: true }).click();
}

async function change(pages: Page[], title: string) {
    const [proposer, ...others] = pages;
    await suggest(proposer, title);
    for (const page of others) {
        await expect(proposer.getByText('Waiting for votes')).toBeVisible();
        await page.getByRole('button', { name: 'Play ' + title, exact: true }).click();
    }
    for (const page of pages) {
        await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
        await expect(page.getByRole('listitem')).toHaveCount(0);
    }
}

test('Keep two friends together across director and private boards without scanning twice', async ({ browser }) => {
    test.setTimeout(130000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest);
    await finish(guest);
    await suggest(guest, 'Reversi');
    await host.getByRole('button', { name: 'Decline game' }).click();
    await suggest(host, 'Four in a Row', 'server');
    await expect(guest.getByText(/^Server referee/)).toBeVisible();
    await guest.getByRole('button', { name: 'Play Four in a Row' }).click();
    await play(host, ['Column 3']);
    await expect(guest.getByRole('listitem')).toHaveText('3');
    await finish(guest);
    const rematch = guest.getByRole('button', { name: 'Rematch' });
    await rematch.click();
    await expect(host.getByText('1 of 2 ready for rematch')).toBeVisible();
    await suggest(host, 'Chess');
    await expect(guest.getByRole('button', { name: 'Play Chess' })).toBeVisible();
    await guest.reload();
    await expect(guest.getByText(/^Hosted by a player/)).toBeVisible();
    await guest.getByRole('button', { name: 'Decline game' }).click();
    await expect(guest.getByRole('button', { name: 'Choose another game' })).toBeVisible();
    await expect(guest.getByText('1 of 2 ready for rematch')).toBeVisible();
    await expect(rematch).toBeDisabled();
    await expect(host.getByRole('button', { name: 'Rematch' })).toBeEnabled();
    await change([host, guest], 'Battleship');
    await host.getByRole('button', { name: 'Deploy fleet' }).click();
    await expect(guest.getByRole('listitem')).toHaveText('Navy deployed');
    await finish(guest);
    await change([guest, host], 'Dominoes');
    await host.getByRole('button', { name: /^Tile / }).first().click();
    await expect(guest.getByRole('listitem')).toHaveCount(1);
    await finish(host);
    await change([guest, host], 'Checkers');
    await play(host, ['a3', 'b4']);
    await expect(guest.getByRole('listitem')).toHaveText('a3–b4');
    await finish(host);
    await change([host, guest], '9×9 Go');
    await host.getByRole('button', { name: 'A9, empty' }).click();
    await expect(guest.getByLabel('A9, Black')).toBeVisible();
    await Promise.all([host.close(), guest.close()]);
});

test('Four players reconnect during a vote and move to a compatible game', async ({ browser }) => {
    test.setTimeout(120000);
    const pages = await startParty(browser, /Ludo/, 4);
    await finish(pages[0]);
    await suggest(pages[0], 'Chinese Checkers');
    await expect(pages[2].getByRole('button', { name: 'Play Chinese Checkers' })).toBeVisible();
    await reconnect(pages[2]);
    for (const page of pages.slice(1)) {
        await page.getByRole('button', { name: 'Play Chinese Checkers' }).click();
    }
    for (const page of pages) {
        await expect(page.getByRole('heading', { name: 'Chinese Checkers' })).toBeVisible();
    }
    await finish(pages[0]);
    const phone = pages[1];
    await phone.setViewportSize({ width: 320, height: 700 });
    const choose = phone.getByRole('button', { name: 'Choose another game' });
    const ink = await phone.getByRole('heading', { name: 'Chinese Checkers' }).evaluate((node) =>
        getComputedStyle(node).color
    );
    expect(ink).not.toBe(await phone.evaluate(() => getComputedStyle(document.documentElement).color));
    await expect.soft(choose).toHaveCSS('color', ink, { timeout: 1000 });
    await expect.soft(phone.getByText(/ready for rematch/)).toHaveCSS('color', ink, { timeout: 1000 });
    await choose.hover();
    await expect.soft(choose).toHaveCSS('color', ink, { timeout: 1000 });
    await choose.click();
    const choices = phone.getByRole('group', { name: 'Next game for 4' });
    await expect.soft(choices).toHaveCSS('color', ink, { timeout: 1000 });
    const compatible = [
        'Ludo',
        'Stigespill Classic',
        'Stigespill Tactical',
        'Sugoroku',
        'Harbor Tiles',
        'Festival Faces',
        'Ridge Lines',
        'Night Market',
        'Waypoints',
        'Lantern Case',
        'Word Ferries',
        'Signal Runs'
    ];
    await expect(choices.getByRole('button', { name: /^Suggest / })).toHaveCount(compatible.length);
    for (const title of compatible) {
        await expect(choices.getByRole('button', { name: 'Suggest ' + title, exact: true })).toBeVisible();
    }
    const suggestion = choices.getByRole('button', { name: 'Suggest Ludo', exact: true });
    await suggestion.hover();
    await expect(suggestion).toHaveCSS('color', ink, { timeout: 1000 });
    await pages[0].getByRole('button', { name: 'Game library' }).click();
    await expect(pages[1].getByText('The table has closed.')).toBeVisible();
    await expect(pages[1].getByRole('heading', { name: 'Chinese Checkers', exact: true })).toBeVisible();
    await Promise.all(pages.map((page) => page.close()));
});
