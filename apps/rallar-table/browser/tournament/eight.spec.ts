import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    copyInvitation,
    createGameNight,
    join,
    openInvitation
} from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import {
    addPlayers,
    connectTablet,
    finishBoard,
    playAtStation,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

async function registerPhone(page: Page) {
    await page.getByRole('checkbox', { name: 'Show my name on the TV and roster' }).check();
    await page.getByRole('button', { name: 'Register myself' }).click();
    await expect(page.getByRole('list', { name: 'Entrants' })).toContainText('Your entry');
}

async function handOver(host: Page, bea: Page) {
    for (const phone of [host, bea]) {
        await phone.getByRole('button', { name: /Back to lobby/ }).click();
    }
    await host.getByRole('button', { name: /Offer hosting to Bea/ }).click();
    await bea.getByRole('button', { name: 'Accept hosting' }).click();
    await expect(bea.getByText('You are hosting.')).toBeVisible();
    for (const phone of [host, bea]) {
        await phone.getByRole('button', { name: 'Tournament Night' }).click();
    }
    await expect(host.getByText('Player 3 vs Player 6')).toBeVisible();
    await expect(host.getByRole('button', { name: /Call match|Pair station/ })).toHaveCount(0);
}

async function registerPlayers(host: Page, bea: Page, cam: Page) {
    const invitation = await copyInvitation(host);
    await host.getByRole('button', { name: 'Tournament Night' }).click();
    await host.getByRole('button', { name: 'Open registration' }).click();
    const roster = host.getByRole('list', { name: 'Entrants' });
    for (const [page, name] of [[bea, 'Bea'], [cam, 'Cam']] as const) {
        await openInvitation(page, invitation);
        await join(page, name);
        await page.getByRole('button', { name: 'Tournament Night' }).click();
        await registerPhone(page);
        await expect(roster).toContainText(name);
    }
    await addPlayers(host, ['Dani', 'Eli']);
    await registerPhone(host);
    await addPlayers(host, ['Fran', 'Gio', 'Hal']);
    await expect(host.getByText(/Estimated finish.*pair a station/i)).toBeVisible();
}

test('eight players finish seven matches on three phones and one station, including two finalists without phones', async ({ browser, page: host }) => {
    test.setTimeout(150000);
    const phone = { viewport: { width: 390, height: 844 } };
    await host.setViewportSize(phone.viewport);
    const bea = await browser.newPage(phone);
    const cam = await browser.newPage(phone);
    const tablet = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await createGameNight(host, 2, 'four-in-a-row');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, host);
    await registerPlayers(host, bea, cam);
    await connectTablet(host, tablet);
    await expect(host.getByText(/7 matches · 2 tables · 1 shared station/)).toBeVisible();
    await expect(host.getByText(/Estimated finish.*30 minutes.*5 minutes per match/i)).toBeVisible();
    await host.getByRole('button', { name: 'Lock draw' }).click();
    await host.getByRole('button', { name: 'Call match 1 · Phones' }).click();
    await host.getByRole('button', { name: 'Call match 2 · Station 1' }).click();
    await bea.getByRole('button', { name: 'Ready · Seat 1' }).click();
    await cam.getByRole('button', { name: 'Ready · Seat 2' }).click();
    await expect(tablet.getByText('Player 3 vs Player 4')).toBeVisible();
    await readyTablet(tablet);
    const boards = host.getByRole('group', { name: 'Four in a Row board' });
    await expect(boards).toHaveCount(2);
    await expect(boards.getByRole('button', { disabled: true })).toHaveCount(14);
    await expect(tv.getByRole('group', { name: 'Four in a Row board' })).toHaveCount(2);
    await expect(tv.getByText(/Next.*Alex.*Player 6/)).toBeVisible();
    await finishBoard(bea, cam, 1);
    await expect(host.getByText('Waiting for a shared station')).toHaveCount(2);
    await expect(host.getByRole('button', { name: 'Call match 3 · Station 1' })).toHaveCount(0);
    await finishBoard(tablet, tablet, 1);
    await expect(boards.getByRole('button', { name: 'Column 4 Red', exact: true })).toHaveCount(2);
    await playAtStation(host, tablet, { slot: 3, winner: 2 });
    await playAtStation(host, tablet, { slot: 4, winner: 1 });
    await playAtStation(host, tablet, { slot: 5, winner: 2 });
    await playAtStation(host, tablet, { slot: 6, winner: 1 });
    await expect(host.getByText('Dani vs Fran')).toBeVisible();
    await handOver(host, bea);
    await playAtStation(bea, tablet, { slot: 7, winner: 1 });
    await expect(bea.getByText('Champion · Dani')).toBeVisible();
    await expect(cam.getByText('Champion · Player 3')).toBeVisible();
    await expect(cam.getByText(/^Won ·/)).toHaveCount(7);
    await expect(cam.getByText(/Dani|Fran|Eli|Gio|Hal/)).toHaveCount(0);
    await expect(tv.getByText('Champion · Player 3')).toBeVisible();
    await bea.getByRole('combobox', { name: 'TV view' }).selectOption('bracket');
    await expect(tv.getByRole('region', { name: 'Tournament bracket' })).toBeInViewport({ ratio: 1 });
    await Promise.all([bea.close(), cam.close(), tablet.close(), tv.close()]);
});
