import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { playDiceTurn, readRoll } from '../game-night/race-turns.ts';
import {
    movesList,
    playRoundMove,
    wonRounds
} from '../game-night/won-rounds.ts';
import {
    checkersTitle,
    createInvitation,
    play,
    register,
    startTable
} from '../players.ts';

test('friends keep the same Four in a Row match when the guest and then the host reload', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Four in a Row/);

    await play(host, ['Column 4']);
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await guest.reload();
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await play(guest, ['Column 3']);

    await expect(host.getByRole('listitem')).toHaveText(['4', '3']);
    await host.reload();
    await expect(host.getByRole('listitem')).toHaveText(['4', '3']);
    await play(host, ['Column 5']);

    for (const player of [host, guest]) {
        await expect(player.getByRole('listitem')).toHaveText(['4', '3', '5']);
    }
    await host.getByRole('button', { name: 'Game library' }).click();
    const library = host.getByRole('heading', { name: 'Game library' });
    await expect(library).toBeVisible();
    await host.reload();
    await expect(library).toBeVisible();

    await guest.close();
    await host.close();
});

test('friends wait for table admission before the first playable turn', async ({ browser }) => {
    test.setTimeout(60000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    const release = Promise.withResolvers<void>();
    const updates = [host, guest].map(async (player) => {
        const arrived = Promise.withResolvers<void>();
        await player.routeWebSocket('**/table-play', (socket) => {
            const referee = socket.connectToServer();
            referee.onMessage(async (message) => {
                arrived.resolve();
                await release.promise;
                socket.send(message);
            });
        });
        await arrived.promise;
    });
    const { link, code } = await createInvitation(host, /Four in a Row/);
    await guest.goto(link);
    await register(guest);
    await guest.getByLabel('Join code').fill(code);
    await guest.getByRole('button', { name: 'Join table' }).click();
    await guest.getByRole('button', { name: 'Ready' }).click();
    await host.getByRole('button', { name: 'Ready' }).click();
    await Promise.all(updates);
    try {
        for (const player of [host, guest]) {
            const waiting = player.getByText('Connecting to table…', { exact: true });
            const turn = player.getByText(/^(Your turn|Friend’s turn)$/);
            await expect(waiting.or(turn)).toHaveText('Connecting to table…');
        }
    }
    finally {
        release.resolve();
    }
    await play(host, ['Column 4']);
    await expect(guest.getByRole('listitem')).toHaveText(['4']);
    await guest.close();
    await host.close();
});

const classics = [
    ...wonRounds,
    { game: 'checkers', title: 'Checkers', opening: 'Red' },
    { game: 'backgammon', title: 'Backgammon', opening: 'Ivory' }
] as const;

for (const round of classics) {
    for (const route of ['account code', 'private link']) {
        test(
            round.title + ' with a server referee recovers both seats via ' + route,
            async ({ page: host, browser }) => {
                test.setTimeout(120000);
                const guest = await browser.newPage();
                try {
                    const title = round.game === 'checkers' ? checkersTitle : new RegExp(round.title);
                    if (route === 'account code') {
                        const { link, code } = await createInvitation(host, title, { referee: 'server' });
                        await guest.goto(link);
                        await register(guest);
                        await expect(guest.getByText(/Hosted by a player|Server referee/)).toHaveCount(0);
                        await guest.getByLabel('Join code').fill(code);
                        await guest.getByRole('button', { name: 'Join table' }).click();
                    }
                    else {
                        await joinPrivateClassic(host, guest, title);
                    }
                    for (const page of [guest, host]) {
                        await expect(page.getByRole('heading', { name: round.title, exact: true })).toBeVisible();
                        await expect(page.getByText(/^Server referee/)).toBeVisible();
                        await page.getByRole('button', { name: 'Ready' }).click();
                    }
                    await expect(host.getByText('You · ' + round.opening, { exact: true })).toBeVisible();
                    await playClassicTurn([host, guest], round, 0);
                    await recoverClassic(host, guest, round);
                    await playClassicTurn([host, guest], round, 1);

                    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
                    await guest.getByRole('button', { name: 'Confirm resignation' }).click();
                    await expect(host.getByText('You won', { exact: true })).toBeVisible();
                    await expect(guest.getByText('You lost', { exact: true })).toBeVisible();
                    for (const page of [guest, host]) {
                        await page.getByRole('button', { name: 'Rematch' }).click();
                    }
                    await expect(guest.getByText('You · ' + round.opening, { exact: true })).toBeVisible();
                    await expect(host.getByText('Friend · ' + round.opening, { exact: true })).toBeVisible();
                    await playClassicTurn([guest, host], round, 0);

                    await guest.getByRole('button', { name: 'Game library' }).click();
                    await expect(host.getByRole('status')).toContainText('The table has closed.');
                    await host.getByRole('button', { name: 'Game library' }).click();
                    for (const page of [host, guest]) {
                        await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
                    }
                }
                finally {
                    await guest.close();
                }
            }
        );
    }
}

async function joinPrivateClassic(host: Page, guest: Page, title: RegExp) {
    await host.goto('/');
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    await host.getByRole('combobox', { name: 'Referee', exact: true }).selectOption('server');
    await host.getByRole('button', { name: 'Host private table' }).click();
    await host.getByText('Invite players').click({ timeout: 30000 });
    await guest.goto(await host.getByLabel('Private link').inputValue());
    await expect(guest.getByLabel('Username')).toHaveCount(0);
    await guest.getByRole('button', { name: 'Join private table' }).click();
}

async function playClassicTurn(players: [Page, Page], round: typeof classics[number], index: 0 | 1) {
    const [first, second] = players;
    if (round.game === 'backgammon') {
        await expect(first.getByText(/^(Your turn|Friend’s turn)$/)).toBeVisible();
        const current = await first.getByText('Your turn', { exact: true }).isVisible() ? first : second;
        await expect(current.getByText('Your turn', { exact: true })).toBeVisible();
        await playDiceTurn(current, 'backgammon');
    }
    else if (round.game === 'checkers') {
        await play(players[index], index === 0 ? ['a3', 'b4'] : ['b6', 'a5']);
    }
    else {
        const { move, seat } = round.moves[index];
        await playRoundMove(players[seat - 1], { game: round.game, move }, 'online');
    }
    for (const page of players) {
        await expect(movesList(page)).toHaveCount(index + 1);
    }
    await expect(movesList(second)).toHaveText(await movesList(first).allTextContents());
}

async function recoverClassic(host: Page, guest: Page, round: typeof classics[number]) {
    const history = await movesList(host).allTextContents();
    const dice = round.game === 'backgammon' ? await readRoll(host) : undefined;
    // The library worker handles root navigations before Playwright can intercept them.
    const tableUrl = host.url();
    const awayUrl = new URL('/friend-away', tableUrl).href;
    await host.route(awayUrl, (route) => route.fulfill({ contentType: 'text/html', body: '<p>Away</p>' }), {
        times: 1
    });
    await host.goto(awayUrl);
    await expect(host.getByText('Away', { exact: true })).toBeVisible();
    expect(await host.evaluate(() => Object.keys(sessionStorage).some((key) => key.startsWith('["rallar-table:host"'))))
        .toBe(false);
    await guest.reload();
    await expect(guest.getByText('Waiting for reconnect…', { exact: true })).toBeVisible();
    await expect(movesList(guest)).toHaveText(history);
    await expect(guest.getByRole('button', { name: 'Resign', exact: true })).toBeDisabled();

    // Back restores the room's history entry. Reload forces a fresh document even with the back-forward cache.
    await host.goBack({ waitUntil: 'commit' });
    await expect(host).toHaveURL(tableUrl);
    await host.reload();
    for (const page of [host, guest]) {
        await expect(page.getByText(/^(Your turn|Friend’s turn)$/)).toBeVisible();
        await expect(movesList(page)).toHaveText(history);
        if (dice) {
            expect(await readRoll(page)).toBe(dice);
        }
    }
}
