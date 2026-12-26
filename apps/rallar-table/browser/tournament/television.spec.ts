import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { createGameNight } from '../game-night/guest-lobby.ts';
import { pairDisplay } from '../game-night/pair-display.ts';
import {
    addPlayers,
    connectTablet,
    finishBoard,
    readyTablet
} from './knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

const sizes = [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }];

async function expectVisibleScreen(tv: Page) {
    const screen = tv.getByRole('region', { name: 'TV view' });
    for (const size of sizes) {
        await tv.setViewportSize(size);
        await expect(screen).toBeInViewport({ ratio: 1 });
        for (const board of await screen.getByRole('group', { name: 'Four in a Row board' }).all()) {
            await expect(board).toBeInViewport({ ratio: 1 });
        }
    }
}

test('a paired TV follows check-in, two boards, the final and champion without taking a seat', async ({ page: host, browser }) => {
    test.setTimeout(120000);
    const tv = await browser.newPage({ viewport: sizes[0] });
    const first = await browser.newPage();
    const second = await browser.newPage();
    await createGameNight(host, 2, 'four-in-a-row');
    await pairDisplay(tv, host);
    await host.getByRole('button', { name: 'Tournament Night' }).click();
    await host.getByRole('button', { name: 'Open registration' }).click();
    await expect(tv.getByRole('heading', { name: 'Friday cup' })).toBeVisible();
    await addPlayers(host, ['Dani', 'Eli', 'Fran', 'Gio']);
    await expect(tv.getByText('Player 4', { exact: true })).toBeVisible();
    await expect(tv.getByText(/Dani|Eli|Fran|Gio/)).toHaveCount(0);
    const invitation = tv.getByRole('img', { name: 'Table invitation QR code' });
    await expect(invitation).toHaveCount(0);
    await host.getByRole('button', { name: 'Show join QR' }).click();
    await expect(invitation).toBeVisible();
    await expectVisibleScreen(tv);
    await host.getByRole('button', { name: 'Hide join QR' }).click();
    await expect(invitation).toHaveCount(0);
    await host.getByRole('button', { name: 'Show join QR' }).click();
    await expect(invitation).toBeVisible();
    await connectTablet(host, first);
    await connectTablet(host, second, 2);
    await host.getByRole('button', { name: 'Lock draw' }).click();
    const bracket = tv.getByRole('region', { name: 'Tournament bracket' });
    await expect(bracket).toBeVisible();
    await expect(invitation).toHaveCount(0);
    await host.getByRole('button', { name: 'Call match 1 · Station 1' }).click();
    await readyTablet(first);
    const boards = tv.getByRole('group', { name: 'Four in a Row board' });
    await expect(boards).toHaveCount(1);
    await expect(tv.getByText(/Next.*Player 3.*Player 4/)).toBeVisible();
    await host.getByRole('button', { name: 'Call match 2 · Station 2' }).click();
    await readyTablet(second);
    const mode = host.getByRole('combobox', { name: 'TV view' });
    await mode.selectOption('both');
    await expect(boards).toHaveCount(2);
    await expect(boards.getByRole('button', { disabled: true })).toHaveCount(14);
    await expectVisibleScreen(tv);
    await mode.selectOption('2');
    await expect(boards).toHaveCount(1);
    await expect(tv.getByText(/Player 3 to move/)).toBeVisible();
    await mode.selectOption('bracket');
    await expect(bracket).toBeVisible();
    await expect(boards).toHaveCount(0);
    await mode.selectOption('auto');
    await finishBoard(first, first, 1);
    await expect(tv.getByText(/Player 1 won/)).toBeVisible();
    await finishBoard(second, second, 1);
    await expect(bracket).toBeVisible();
    await host.getByRole('button', { name: 'Call match 3 · Station 1' }).click();
    await readyTablet(first);
    await expect(boards).toHaveCount(1);
    await expect(tv.getByText(/Final.*Table 1/)).toBeVisible();
    await expectVisibleScreen(tv);
    await finishBoard(first, first, 1);
    await expect(bracket).toBeVisible();
    await expect(tv.getByText('Champion · Player 1')).toBeVisible();
    await expectVisibleScreen(tv);
    await expect(tv.getByText(/Dani|Eli|Fran|Gio/)).toHaveCount(0);
    await Promise.all([tv.close(), first.close(), second.close()]);
});

test('eight public names fit on the TV and a late display sees the locked draw', async ({ page: host, browser }) => {
    test.setTimeout(60000);
    await createGameNight(host, 2, 'four-in-a-row');
    await host.getByRole('button', { name: 'Tournament Night' }).click();
    await host.getByRole('button', { name: 'Open registration' }).click();
    for (const initial of 'ABCDEFGH') {
        await host.getByLabel('Player agrees to show this name publicly').check();
        await addPlayers(host, [initial.padEnd(24, 'M')]);
    }
    await host.getByRole('button', { name: 'Lock draw' }).click();
    await expect(host.getByRole('heading', { name: /Tournament draw/ })).toBeVisible();
    await host.getByRole('button', { name: /Back to lobby/ }).click();
    const tv = await browser.newPage({ viewport: sizes[0] });
    await pairDisplay(tv, host);
    await expect(tv.getByRole('article')).toHaveCount(7);
    await expect(tv.getByText(/#8 · H/)).toBeVisible();
    await expectVisibleScreen(tv);
    await tv.close();
});
