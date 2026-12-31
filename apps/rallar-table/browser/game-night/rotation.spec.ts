import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { play, readBoard } from '../players.ts';
import { launchAlert, readNextOffer } from './alerts/launch-alert.ts';
import {
    admit,
    copyInvitation,
    createGameNight,
    finishCheckers,
    releaseTable,
    replayEventRequest,
    takeSeat
} from './guest-lobby.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('two queued watchers recover a lost move acknowledgement and rotate back after a Checkers win', async ({ browser, page: alex }) => {
    test.setTimeout(150000);
    await createGameNight(alex);
    const link = await copyInvitation(alex);
    const bea = await browser.newPage();
    const cam = await browser.newPage();
    const dani = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await admit(bea, link, 'Bea');
    await admit(cam, link, 'Cam');
    await admit(dani, link, 'Dani');

    const socket = bea.waitForEvent('websocket', (socket) => new URL(socket.url()).pathname === '/table-round');
    await takeSeat(bea);
    await expect(bea.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(cam);
    await expect(bea.getByText('You · Red')).toBeVisible();
    await expect(cam.getByText('You · Ivory')).toBeVisible();
    const opening = await readBoard(bea);
    const everyone = [alex, dani, bea, cam];
    await watchAndQueue([alex, dani]);
    await dani.getByRole('button', { name: 'Leave queue' }).click();
    await expect(dani.getByText('Watching', { exact: true })).toBeVisible();
    await dani.getByRole('button', { name: 'Play next' }).click();
    await expect(dani.getByRole('button', { name: 'Leave queue' })).toBeVisible();

    const sent = (await socket).waitForEvent('framesent', (frame) => String(frame.payload).includes('"kind":"turn"'));
    await play(bea, ['c3', 'd4']);
    const oldTurn = (await sent).payload;
    for (const watcher of [alex, dani]) {
        await expect(watcher.getByRole('button', { name: 'd4 red' })).toBeDisabled();
        await expect(watcher.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(['c3–d4']);
    }
    await finishCheckers(bea, cam);
    await expect(bea.getByText(/host.*release.*Play next/i)).toBeVisible();
    await bea.getByRole('button', { name: 'Back to lobby' }).click();
    await expect(bea.getByRole('group', { name: 'Checkers board' })).toBeHidden();
    await expect(bea.getByRole('button', { name: 'Resume seat' })).toBeEnabled();
    await expect(alex.getByText('Red won')).toBeVisible();
    await alex.getByRole('button', { name: 'Back to lobby' }).click();
    await expect(alex.getByRole('group', { name: 'Checkers board' })).toBeHidden();
    await expect(alex.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    await releaseTable(alex);

    // Replay the previous opening with the new Red player's authority and the same starting revision.
    const replayed = Promise.withResolvers<void>();
    let replay = true;
    for (const watcher of [alex, dani]) {
        await watcher.routeWebSocket('**/table-round', (socket) => {
            const server = socket.connectToServer();
            let dropAcknowledgement = false;
            socket.onMessage((message) => {
                if (replay && String(message).includes('"kind":"turn"')) {
                    replay = false;
                    dropAcknowledgement = true;
                    server.send(oldTurn);
                    replayed.resolve();
                    return;
                }
                server.send(message);
            });
            server.onMessage(async (message) => {
                if (dropAcknowledgement && String(message).includes('a3–b4')) {
                    await Promise.all([socket.close(), server.close()]);
                    return;
                }
                socket.send(message);
            });
        });
        const seat = watcher.getByRole('button', { name: 'Take seat' });
        await expect(seat).toBeInViewport();
        await seat.click();
    }
    await watchAndQueue([bea, cam]);
    await expectFreshTable(everyone, opening);
    const [red, ivory] = await readSeats(alex, dani);
    await play(red, ['a3', 'b4']);
    await replayed.promise;
    await expect(red.getByText('Your turn')).toBeVisible();
    expect(await readBoard(red)).toEqual(opening);
    await play(red, ['a3', 'b4']);
    await expect(ivory.getByText(/Waiting for reconnect/)).toBeVisible();
    await expect(ivory.getByRole('button', { name: 'b4 red' })).toBeVisible();
    await red.getByRole('button', { name: 'Reconnect', exact: true }).click();
    await expect(red.getByText('Opponent’s turn')).toBeVisible();
    await expect(ivory.getByText('Your turn')).toBeVisible();
    for (const watcher of [bea, cam]) {
        await expect(watcher.getByText('Ivory to move')).toBeVisible();
    }
    const recovered = await readBoard(ivory);
    for (const person of everyone) {
        await expect(person.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(['a3–b4']);
        expect(await readBoard(person)).toEqual(recovered);
    }
    await play(ivory, ['b6', 'a5']);
    await expect(red.getByText('Your turn')).toBeVisible();
    await releaseTable(alex);
    for (const player of [bea, cam]) {
        await player.getByRole('button', { name: 'Take seat' }).click();
    }
    for (const watcher of [alex, dani]) {
        await watcher.getByRole('button', { name: 'Watch', exact: true }).click();
        await expect(watcher.getByRole('button', { name: /^e3 red/ })).toBeDisabled();
    }
    await expectFreshTable(everyone, opening);
    const [nextRed, nextIvory] = await readSeats(bea, cam);
    await play(nextRed, ['e3', 'd4']);
    await expect(nextIvory.getByText('Your turn')).toBeVisible();
    for (const person of everyone) {
        await expect(person.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(['e3–d4']);
        await expect(person.getByRole('button', { name: 'd4 red' })).toBeVisible();
    }
    await expect(alex.getByRole('button', { name: 'Release table' })).toBeEnabled();
    await Promise.all([bea.close(), cam.close(), dani.close()]);
});

async function readSeats(first: Page, second: Page): Promise<[Page, Page]> {
    const [red, ivory] = await first.getByText('You · Red').isVisible() ? [first, second] : [second, first];
    await expect(red.getByText('You · Red')).toBeVisible();
    await expect(ivory.getByText('You · Ivory')).toBeVisible();
    return [red, ivory];
}

async function watchAndQueue(watchers: Page[]) {
    for (const watcher of watchers) {
        await watcher.getByRole('button', { name: 'Watch', exact: true }).click();
        await watcher.getByRole('button', { name: 'Play next' }).click();
        await expect(watcher.getByRole('button', { name: 'Leave queue' })).toBeVisible();
        await expect(watcher.getByRole('button', { name: 'Take seat' })).toBeHidden();
        await expect(watcher.getByRole('button', { name: /^c3 red/ })).toBeDisabled();
    }
}

async function expectFreshTable(everyone: Page[], opening: Awaited<ReturnType<typeof readBoard>>) {
    for (const person of everyone) {
        expect(await readBoard(person)).toEqual(opening);
        await expect(person.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(0);
    }
}

test('a host can release an incomplete table and the lone player can queue again', async ({ browser, page }) => {
    await createGameNight(page);
    const player = await browser.newPage();
    await admit(player, await copyInvitation(page), 'Bea');
    await takeSeat(player);
    await expect(player.getByText('Waiting for opponent')).toBeVisible();
    await expect(player.getByRole('group', { name: 'Checkers board' })).toBeHidden();
    await releaseTable(page);
    await expect(player.getByRole('region', { name: 'Checkers round' })).toBeHidden();
    await takeSeat(player);
    await expect(player.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(page);
    await play(player, ['e3', 'd4']);
    await expect(page.getByRole('button', { name: 'd4 red' })).toBeVisible();
    await player.close();
});

test('namesakes keep separate turns through duplicate claims, reload and a confirmed exit', async ({ browser, page }) => {
    test.setTimeout(90000);
    await createGameNight(page);
    const link = await copyInvitation(page);
    const first = await browser.newPage();
    const second = await browser.newPage();
    await admit(first, link, 'Cam');
    await admit(second, link, 'Cam');

    await first.getByRole('button', { name: 'Play next' }).click();
    await expect(first.getByRole('button', { name: 'Take seat' })).toBeEnabled();
    await first.route('**/event/requests/*', async (route) => {
        const accepted = await replayEventRequest(first, route.request());
        expect(accepted >= 200 && accepted < 300).toBe(true);
        await route.continue();
    }, { times: 1 });
    await first.getByRole('button', { name: 'Take seat' }).click();
    await expect(first.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(second);
    await expect(second.getByText('You · Ivory')).toBeVisible();
    await expect(second.getByRole('button', { name: 'a3 red' })).toBeDisabled();
    await play(first, ['a3', 'b4']);
    await expect(second.getByText('Your turn')).toBeVisible();
    await second.reload();
    await expect(first.getByText(/Waiting for reconnect/)).toBeVisible();
    await expect(first.getByRole('button', { name: 'b4 red' })).toBeDisabled();
    await second.getByRole('button', { name: 'Resume seat' }).click();
    await expect(second.getByText('You · Ivory')).toBeVisible();
    await expect(second.getByRole('button', { name: 'b4 red' })).toBeVisible();
    await play(second, ['b6', 'a5']);
    await expect(first.getByText('Your turn')).toBeVisible();
    await first.getByRole('button', { name: 'Leave round' }).click();
    await first.getByRole('button', { name: 'Confirm leave' }).click();
    for (const player of [first, second]) {
        await expect(player.getByText(/interrupted.*no winner/i)).toBeVisible();
        await expect(player.getByRole('button', { name: 'b4 red' })).toBeDisabled();
    }
    await first.getByRole('button', { name: 'Back to lobby' }).click();
    await first.getByRole('button', { name: 'Resume seat' }).click();
    await expect(first.getByText(/interrupted.*no winner/i)).toBeVisible();
    await releaseTable(page);
    for (const player of [first, second]) {
        await expect(player.getByRole('button', { name: 'Play next' })).toBeEnabled();
        await player.close();
    }
});

test('an expired claim cannot displace the next waiting player', async ({ browser, page }) => {
    test.setTimeout(180000);
    await createGameNight(page);
    const link = await copyInvitation(page);
    const lateContext = await browser.newContext();
    const late = await lateContext.newPage();
    const next = await browser.newPage();
    await admit(late, link, 'Bea');
    await admit(next, link, 'Cam');
    await takeSeat(page);
    const alert = readNextOffer(late);
    await late.getByRole('button', { name: 'Play next' }).click();
    await expect(late.getByRole('timer')).toBeVisible();
    await next.getByRole('button', { name: 'Play next' }).click();
    await expect(next.getByRole('button', { name: 'Leave queue' })).toBeVisible();

    const path = '**/event/requests/*';
    // Hold a genuine claim off-server until the real offer deadline passes and another guest takes it.
    await late.route(path, (route) => route.abort('failed'), { times: 1 });
    const lost = late.waitForRequest(path);
    await late.getByRole('button', { name: 'Take seat' }).click();
    const claim = await lost;
    const accept = next.getByRole('button', { name: 'Take seat' });
    await expect(accept).toBeEnabled({ timeout: 140000 });
    await accept.click();
    await expect(next.getByText('You · Ivory')).toBeVisible();
    expect(await replayEventRequest(late, claim)).toBe(400);
    await expect(late.getByText(/offer expired/i)).toBeVisible();
    const returning = await launchAlert(late, await alert);
    await expect(returning.getByRole('status').filter({ hasText: 'This table alert has expired.' })).toBeVisible();
    await expect(returning.getByRole('button', { name: /Take seat|Resume seat/ })).toHaveCount(0);
    await returning.getByRole('button', { name: 'Play next' }).click();
    await expect(returning.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    await play(page, ['c3', 'd4']);
    await expect(next.getByRole('button', { name: 'd4 red' })).toBeVisible();
    await Promise.all([next.close(), lateContext.close()]);
});
