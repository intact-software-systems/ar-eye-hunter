import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { wonCheckersGame } from '../../tests/checkers/won-checkers-game.ts';
import {
    clickSquare,
    play
} from '../players.ts';
import {
    copyInvitation,
    join,
    openInvitation,
    takeSeat
} from './guest-lobby.ts';
import { pairDisplay } from './pair-display.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('a timed turn stays playable when the opponent disconnects and expires once for the absent player', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    await hostTimedGame(host, 'four-in-a-row');
    const invitation = await copyInvitation(host);
    const guest = await browser.newPage();
    const watcher = await browser.newPage({ viewport: { width: 375, height: 745 } });
    for (const [page, name] of [[guest, 'Bea'], [watcher, 'Cam']] as const) {
        await openInvitation(page, invitation);
        await join(page, name);
    }
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await expect(turnClock(host)).toBeHidden();
    await guest.getByRole('button', { name: 'Play next' }).click();
    await expect(guest.getByRole('timer')).toHaveText(/\d{2,3}s remaining/);
    await expect(turnClock(guest)).toBeHidden();
    await guest.getByRole('button', { name: 'Take seat' }).click();
    await expect(host.getByText('Your turn')).toBeVisible();
    await watcher.getByRole('button', { name: 'Watch', exact: true }).click();
    await expect(watcher.getByText('Red to move')).toBeVisible();

    for (const page of [host, guest, watcher]) {
        await expect(turnClock(page)).toBeVisible();
    }
    await guest.reload();
    await expect(guest.getByRole('button', { name: 'Resume seat' })).toBeVisible();
    await expect(turnClock(host)).toContainText(/\b2[0-5](?!\d)/);
    await play(host, ['Column 4']);
    await expect(turnClock(watcher)).toContainText(/\b(30|2[6-9])(?!\d)/);
    await guest.getByRole('button', { name: 'Resume seat' }).click();
    await expect(guest.getByText('Your turn')).toBeVisible();
    await guest.reload();
    await expect(guest.getByText(/30 seconds per turn. The clock runs even if you disconnect/)).toBeVisible();
    await expect(host.getByText(/Waiting for reconnect/)).toBeVisible();
    await expect(host.getByText(/Time expired/)).toBeVisible({ timeout: 40000 });
    await expect(watcher.getByText('Red won')).toBeVisible();
    await guest.getByRole('button', { name: 'Resume seat' }).click();
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(host.getByText('You won')).toBeVisible();
    for (const page of [guest, watcher]) {
        await expect(page.getByText(/Time expired/)).toBeVisible();
    }
    await expect(guest.getByRole('group', { name: 'Four in a Row board' }).getByRole('button', { disabled: true }))
        .toHaveCount(7);
    await expect(guest.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(['4']);

    await watcher.getByRole('button', { name: 'Back to lobby' }).click();
    await watcher.getByRole('button', { name: 'Evening standings' }).click();
    await expect(watcher.getByRole('table', { name: 'Human games' }).getByRole('cell')).toHaveText([
        '1',
        '0',
        '0',
        '0',
        '0',
        '1'
    ]);
    await Promise.all([guest.close(), watcher.close()]);
});

test('timed Checkers passes the clock only after the last jump of a capture', async ({ page: host, browser }) => {
    test.setTimeout(180000);
    await hostTimedGame(host, 'checkers');
    const guest = await browser.newPage({ viewport: { width: 375, height: 745 } });
    try {
        await openInvitation(guest, await copyInvitation(host));
        await expect(guest.getByText(/Join the Checkers evening.*Each turn lasts 30 seconds/)).toBeVisible();
        await join(guest, 'Bea');
        await takeSeat(host);
        await expect(host.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(guest);
        for (const [index, path] of wonCheckersGame.slice(0, 6).entries()) {
            await play(index % 2 ? guest : host, path);
        }

        await expect(host.getByText('Your turn')).toBeVisible();
        await expect(turnClock(host)).toHaveText(/^2[0-5]s to move$/);
        await play(host, ['h4', 'f6']);
        await clickSquare(host, 'g7');
        await expect(host.getByRole('button', { name: 'd8 empty available' })).toBeEnabled();
        await expect(guest.getByRole('button', { name: 'h4 red' })).toBeDisabled();
        const moves = guest.getByRole('list', { name: 'Moves' }).getByRole('listitem');
        await expect(moves).toHaveCount(6);
        expect(await turnClock(host).innerText()).toMatch(/^(?:2[0-5]|1\d|\d)s to move$/);

        await clickSquare(host, 'd8');
        await expect(guest.getByText('Your turn')).toBeVisible();
        await expect(turnClock(guest)).toHaveText(/^(?:30|2[6-9])s to move$/);
        await expect(moves).toHaveCount(7);
        await expect(moves.last()).toHaveText('h4–f6–d8');
        await expect(guest.getByRole('button', { name: 'd8 red king' })).toBeVisible();

        await guest.reload();
        await expect(host.getByText(/Waiting for reconnect/)).toBeVisible();
        await expect(host.getByText(/Time expired/)).toBeVisible({ timeout: 40000 });
        await guest.getByRole('button', { name: 'Resume seat' }).click();
        await expect(guest.getByText('You lost')).toBeVisible();
        await expect(host.getByText('You won')).toBeVisible();
        await expect(moves).toHaveCount(7);
        await expect(turnClock(guest)).toBeHidden();
    }
    finally {
        await guest.close();
    }
});

test('both phones and the paired TV agree on a timed Black Hole finish', async ({ page: host, browser }) => {
    test.setTimeout(180000);
    await hostTimedGame(host, 'black-hole');
    const guest = await browser.newPage({ viewport: { width: 320, height: 680 } });
    await openInvitation(guest, await copyInvitation(host));
    await expect(guest.getByText(/Each turn lasts 30 seconds/)).toBeVisible();
    await join(guest, 'Bea');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, host);
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await expect(host.getByText('Your turn')).toBeVisible();
    await expect(tv.getByText(/\d+s to move/)).toBeVisible();
    const moves = 'A1 B1 B2 C1 E1 C2 C3 D1 D2 D3 D4 F3 E3 E2 F1 E4 E5 F4 F5 F6';
    for (const [index, cell] of moves.split(' ').entries()) {
        const player = index % 2 ? guest : host;
        await player.getByRole('button', { name: cell + ' empty available' }).click();
    }
    await expect(host.getByText('You won')).toBeVisible();
    await expect(guest.getByText('You lost')).toBeVisible();
    await expect(tv.getByText('Red won')).toBeVisible();
    for (const page of [host, guest, tv]) {
        await expect(page.getByText(/Around F2 .*Red 11 .*Blue 13/)).toBeVisible();
    }
    await expect(tv.getByRole('group', { name: 'Black Hole board' })).toBeInViewport({ ratio: 1 });
    await expect(tv.getByRole('table', { name: 'Human games' }).getByRole('rowheader')).toHaveCount(2);
    await Promise.all([guest.close(), tv.close()]);
});

async function hostTimedGame(
    host: Page,
    game: 'checkers' | 'four-in-a-row' | 'black-hole' | 'stigespill-tactical' | 'sugoroku'
) {
    await host.goto('/');
    await host.getByRole('button', { name: 'Host Game Night' }).click();
    await host.getByLabel('Display name').fill('Alex');
    await host.getByRole('combobox', { name: 'Game', exact: true }).selectOption(game);
    const timed = host.getByRole('checkbox', { name: '30 seconds per turn' });
    await expect(timed).toBeVisible();
    await expect(timed).not.toBeChecked();
    await timed.check();
    await host.getByRole('button', { name: /^Create/ }).click();
}

function turnClock(page: Page) {
    return page.getByRole('timer', { name: 'Turn clock' });
}

for (
    const [game, name, first, second] of [['stigespill-tactical', 'Stigespill Tactical', /Pawn 2 →/, /Pawn 1 →/], [
        'sugoroku',
        'Sugoroku',
        /Ridge →/,
        /River →/
    ]] as const
) {
    test(name + ' shows the same timed choice on both phones and TV', async ({ page: host, browser }) => {
        test.setTimeout(180000);
        await hostTimedGame(host, game);
        const guest = await browser.newPage({ viewport: { width: 320, height: 680 } });
        await openInvitation(guest, await copyInvitation(host));
        await expect(guest.getByText(new RegExp('Join the ' + name + ' evening started by Alex.*30 seconds')))
            .toBeVisible();
        await join(guest, 'Bea');
        const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        await pairDisplay(tv, host);
        await takeSeat(host);
        await expect(host.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(guest);
        await expect(host.getByText('Your turn')).toBeVisible();
        await host.getByRole('button', { name: 'Roll die' }).click();
        const board = host.getByRole('group', { name: name + ' board' });
        const choice = board.getByRole('button', { name: first });
        await expect(choice).toBeEnabled();
        const guestBoard = guest.getByRole('group', { name: name + ' board' });
        await expect(guestBoard.getByRole('button', { name: await choice.innerText() })).toBeDisabled();
        const television = tv.getByRole('group', { name: name + ' board' });
        await expect(television.getByText(await board.getByText(/Red rolled [1-6]/).innerText())).toBeVisible();
        await expect(television).toBeInViewport({ ratio: 1 });
        await choice.click();
        await expect(guest.getByText('Your turn')).toBeVisible();
        await expect(turnClock(guest)).toBeVisible();
        await expect(tv.getByText('Blue to move')).toBeVisible();
        const move = await host.getByRole('list', { name: 'Moves' }).getByRole('listitem').last().innerText();
        await expect(tv.getByText(move)).toBeInViewport({ ratio: 1 });
        await expect(television).toBeInViewport({ ratio: 1 });
        await guest.getByRole('button', { name: 'Roll die' }).click();
        await expect(tv.getByText(/Blue rolled [1-6]/)).toBeVisible();
        await expect(tv.getByText(move)).toBeInViewport({ ratio: 1 });
        await expect(television).toBeInViewport({ ratio: 1 });
        await guest.getByRole('button', { name: second }).click();
        await expect(host.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(4);
        await Promise.all([guest.close(), tv.close()]);
    });
}
