import {
    expect,
    test,
    type Page
} from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';

import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { coordinate } from '../../src/battleship/fleet.ts';
import type { Seat } from '../../src/table-match.ts';
import { deployFleet, type Deployment } from '../battleship/deploy-fleet.ts';
import { takeMatchedSeats } from './gathering/take-matched-seats.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    releaseTable,
    takeSeat
} from './guest-lobby.ts';
import { pairDisplay } from './pair-display.ts';

interface Battle {
    readonly id: string;
    readonly fleets: readonly [Deployment, Deployment];
    readonly shots: readonly { readonly cell: number; readonly mark: 'Hit' | 'Miss' | 'Sunk'; }[];
}

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('Battleship times shots only after both fleets deploy on a timed night', async ({ browser, page: host }) => {
    test.setTimeout(90000);
    await host.goto('/');
    await host.getByRole('button', { name: 'Host Game Night' }).click();
    await host.getByLabel('Display name').fill('Alex');
    await host.getByRole('combobox', { name: 'Game', exact: true }).selectOption('battleship');
    const timed = host.getByRole('checkbox', { name: '30 seconds per shot' });
    await expect(timed).not.toBeChecked();
    await timed.check();
    await host.getByRole('button', { name: /^Create/ }).click();
    const guest = await browser.newPage({ viewport: { width: 375, height: 745 } });
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    try {
        await openInvitation(guest, await copyInvitation(host));
        await expect(guest.getByText(/30 seconds per shot.*Setup is untimed/)).toBeVisible();
        await join(guest, 'Bea');
        await pairDisplay(tv, host);
        await takeSeat(host);
        await expect(host.getByText('Waiting for opponent')).toBeVisible();
        await takeSeat(guest);
        await expect(tv.getByText('Deploying fleets')).toBeVisible();
        const clocks = [
            host.getByRole('timer', { name: 'Turn clock' }),
            guest.getByRole('timer', { name: 'Turn clock' }),
            tv.getByText(/^\d+s to move$/)
        ];
        await Promise.all(clocks.map((clock) => expect(clock).toBeHidden()));

        await deployFleet(host);
        await expect(guest.getByText('Your turn')).toBeVisible();
        await expect(tv.getByText('Gold to move')).toBeVisible();
        await Promise.all(clocks.map((clock) => expect(clock).toBeHidden()));
        await deployFleet(guest);
        await expect(host.getByText('Your turn')).toBeVisible();
        await Promise.all(clocks.map((clock) => expect(clock).toBeVisible()));
        await Promise.all(clocks.map((clock) => expect(clock).toHaveText(/^\d+s to move$/)));

        await host.getByRole('button', { name: 'Fire A1', exact: true }).click();
        await expect(guest.getByText('Your turn')).toBeVisible();
        await expect(tv.getByRole('button', { name: /^A1 (Hit|Miss)$/ })).toBeDisabled();
        await expect(host.getByRole('button', { name: 'Fire A2', exact: true })).toBeDisabled();
        await expect(guest.getByRole('timer', { name: 'Turn clock' })).toHaveText(/^\d+s to move$/);
    }
    finally {
        await Promise.all([guest.close(), tv.close()]);
    }
});

test('party hosts keep Battleship through reload, confirmation, invitations and play', async ({ browser, page: navy }) => {
    test.skip(process.env.TABLE_PARTIES === 'false' || process.env.TABLE_MATCHMAKING === 'false', 'Requires matching');
    test.setTimeout(150000);
    const gold = await browser.newPage();
    try {
        await takeMatchedSeats(navy, gold, { game: 'battleship', title: 'Battleship' });
        await playBattle(navy, gold, true);
        await expect(navy.getByText('You won')).toBeVisible();
        await expect(gold.getByText('You lost')).toBeVisible();
        await gold.getByRole('button', { name: 'Back to lobby' }).click();
        await expectVisitor(gold, 'Battleship');
    }
    finally {
        await gold.close();
    }
});

test('watchers stop seeing deployment when a player confirms leaving during setup', async ({ browser, page: host }) => {
    await createGameNight(host, 1, 'battleship');
    const invitation = await copyInvitation(host);
    const player = await browser.newPage();
    const watcher = await browser.newPage();
    await openInvitation(player, invitation);
    await join(player, 'Bea');
    await openInvitation(watcher, invitation);
    await join(watcher, 'Cam');
    await takeSeat(host);
    await takeSeat(player);
    await watchDeployment(watcher);

    await player.getByRole('button', { name: 'Leave round' }).click();
    await player.getByRole('button', { name: 'Confirm leave' }).click();
    const round = watcher.getByRole('region', { name: 'Battleship round' });
    await expect(round.getByText('Round interrupted · no winner')).toBeVisible();
    await expect(round.getByText('Deploying fleets')).toBeHidden();
    await Promise.all([player.close(), watcher.close()]);
});

test('Battleship shares only public shots with watchers and former players through reconnect and rotation', async ({ browser, page: host }) => {
    test.setTimeout(150000);
    const navy = await browser.newPage();
    const gold = await browser.newPage();
    const visitor = await browser.newPage({ viewport: { width: 375, height: 745 } });
    const hostFrames = observeRound(host);
    const navyFrames = observeRound(navy);
    const goldFrames = observeRound(gold);
    const visitorFrames = observeRound(visitor);

    await createGameNight(host, 1, 'battleship');
    const invitation = await copyInvitation(host);
    for (const [index, guest] of [navy, gold, visitor].entries()) {
        await openInvitation(guest, invitation);
        await expect(guest.getByText(/Join the Battleship evening/)).toBeVisible();
        await join(guest, ['Bea', 'Cam', 'Dani'][index]);
        await expectVisitor(guest, 'Battleship');
    }
    await takeSeat(navy);
    await expect(navy.getByText('Waiting for opponent')).toBeVisible();
    await visitor.getByRole('button', { name: 'Play next' }).click();
    await expect(visitor.getByRole('status').filter({ hasText: /Your seat.*Table 1.*Battleship/ })).toBeVisible();
    await visitor.getByRole('button', { name: 'Decline' }).click();
    await expect(visitor.getByRole('button', { name: 'Play next' })).toBeEnabled();
    await takeSeat(gold);
    await expect(navy.getByText('You · Navy')).toBeVisible();
    await expect(gold.getByText('You · Gold')).toBeVisible();
    for (const watcher of [host, visitor]) {
        await watchDeployment(watcher);
        await watcher.getByRole('button', { name: 'Play next' }).click();
        await expect(watcher.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    }

    const first = await playBattle(navy, gold, true);
    await expect(navy.getByText('You won')).toBeVisible();
    await expect(gold.getByText('You lost')).toBeVisible();
    for (const watcher of [host, visitor]) {
        await expect(watcher.getByText('Navy won')).toBeVisible();
        await expectPublicShots(watcher, first);
    }
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    await visitor.getByRole('button', { name: 'Leave queue' }).click();
    const playNext = visitor.getByRole('button', { name: 'Play next' });
    await expect(playNext).toBeEnabled();
    await visitor.evaluate(() => window.scrollTo(0, 0));
    await expect(visitor.getByRole('group', { name: 'Gold shots' })).toBeInViewport({ ratio: 1 });
    await playNext.click();
    await expect(visitor.getByRole('button', { name: 'Leave queue' })).toBeVisible();
    await releaseTable(host);
    for (const former of [navy, gold]) {
        await expect(former.getByRole('button', { name: 'Play next' })).toBeEnabled();
    }
    const firstNavy = navyFrames();
    const battle = { ...first, id: readMatchId(firstNavy) };
    expectPrivateFrames(firstNavy, battle, 0);
    expectPrivateFrames(goldFrames(), battle, 1);
    expectPrivateFrames(hostFrames(), battle, null);
    expectPrivateFrames(visitorFrames(), battle, null);

    for (const watcher of [host, visitor]) {
        await watcher.getByRole('button', { name: 'Take seat' }).click();
    }
    for (const former of [navy, gold]) {
        await watchDeployment(former);
    }
    const hostStarts = await host.getByText('You · Navy').isVisible();
    const [nextNavy, nextGold] = hostStarts ? [host, visitor] : [visitor, host];
    await expect(nextNavy.getByText('You · Navy')).toBeVisible();
    await expect(nextGold.getByText('You · Gold')).toBeVisible();
    const second = await playBattle(nextNavy, nextGold, false);
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    for (const former of [navy, gold]) {
        await expectPublicShots(former, second);
    }
    const nextHostFrames = hostFrames();
    const replacement = { ...second, id: readMatchId(nextHostFrames) };
    expect(replacement.id !== battle.id).toBe(true);
    expectPrivateFrames(nextHostFrames, replacement, hostStarts ? 0 : 1);
    expectPrivateFrames(visitorFrames(), replacement, hostStarts ? 1 : 0);
    expectPrivateFrames(navyFrames(), replacement, null);
    expectPrivateFrames(goldFrames(), replacement, null);
    await Promise.all([navy.close(), gold.close(), visitor.close()]);
});

async function watchDeployment(page: Page) {
    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    const round = page.getByRole('region', { name: 'Battleship round' });
    await expect(round.getByText('Deploying fleets')).toBeVisible();
    await expect(round.getByText('No moves yet')).toBeVisible();
    await expect(round.getByRole('button', { name: /Deploy|Shuffle|Fire |Your fleet/ })).toHaveCount(0);
}

async function playBattle(navy: Page, gold: Page, finish: boolean): Promise<Omit<Battle, 'id'>> {
    const home = await deployFleet(navy);
    await expect(gold.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText(['Navy deployed']);
    const away = await deployFleet(gold);
    await expect(navy.getByText('Your turn')).toBeVisible();
    await expect(navy.getByRole('timer', { name: 'Turn clock' })).toBeHidden();
    // Each ship's cells are in grid order. Gold fires in that same order starting at A1.
    const shots: Battle['shots'][number][] = [];
    for (const [index, target] of away.targets.entries()) {
        await navy.getByRole('button', { name: 'Fire ' + coordinate(target.cell), exact: true }).click();
        shots.push(target);
        if (index === away.targets.length - 1) {
            break;
        }
        if (index === 0 && finish) {
            await expect(gold.getByText('Your turn')).toBeVisible();
            await gold.reload();
            await expect(navy.getByText(/Waiting for reconnect/)).toBeVisible();
            await gold.getByRole('button', { name: 'Resume seat' }).click();
            await expect(gold.getByText('Your turn')).toBeVisible();
        }
        await gold.getByRole('button', { name: 'Fire ' + coordinate(index), exact: true }).click();
        shots.push(home.targets.find(({ cell }) => cell === index) ?? { cell: index, mark: 'Miss' });
        if (!finish) {
            await expect(navy.getByText('Your turn')).toBeVisible();
            break;
        }
    }
    return { fleets: [home, away], shots };
}

async function expectPublicShots(page: Page, { shots }: Omit<Battle, 'id'>) {
    const round = page.getByRole('region', { name: 'Battleship round' });
    await expect(round.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(2 + shots.length);
    await expect(round.getByRole('button', { name: /Deploy|Shuffle|Fire |Your fleet/ })).toHaveCount(0);
    for (const [index, name] of ['Navy shots', 'Gold shots'].entries()) {
        await round.getByRole('button', { name }).click();
        const chart = round.getByRole('group', { name });
        const { cell, mark } = shots[index];
        await expect(chart.getByRole('button', { name: coordinate(cell) + ' ' + mark, exact: true })).toBeDisabled();
        await expect(chart.getByRole('button', { disabled: false })).toHaveCount(0);
    }
}

function observeRound(page: Page) {
    const frames: ApiJsonObject[] = [];
    page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname === '/table-round') {
            socket.on('framereceived', ({ payload }) => {
                const frame = JSON.parse(payload.toString());
                if (!isApiJsonObject(frame)) {
                    throw new Error('Expected a Game Night response object');
                }
                frames.push(frame);
            });
        }
    });
    return function takeFrames () {
        return frames.splice(0);
    };
}

function readMatchId(frames: readonly ApiJsonObject[]) {
    for (const { match } of frames) {
        if (isApiJsonObject(match) && typeof match.id === 'string' && match.id.length > 0) {
            return match.id;
        }
    }
    throw new Error('Missing Battleship match');
}

function expectPrivateFrames(frames: readonly ApiJsonObject[], battle: Battle, seat: Seat | null) {
    const revisions = new Set<number>();
    const game = 'battleship';
    for (const [index, frame] of frames.entries()) {
        if (
            isDeepStrictEqual(frame, { game }) ||
            [0, 1].some((ready) =>
                isDeepStrictEqual(frame, { game, seat: null, ready, paused: false, interrupted: false })
            )
        ) {
            continue;
        }
        if (!isApiJsonObject(frame.match) || typeof frame.match.revision !== 'number') {
            throw new Error('Unexpected Battleship response');
        }
        const revision = frame.match.revision;
        const paused = frame.paused === true;
        const expected = {
            game,
            seat,
            ready: paused ? 1 : 2,
            paused,
            interrupted: false,
            match: expectedMatch(battle, seat, revision)
        };
        // Keep private positions out of assertion diffs.
        expect(isDeepStrictEqual(frame, expected), 'Unexpected projection in frame ' + index + ' for seat ' + seat)
            .toBe(true);
        revisions.add(revision);
    }
    expect([...revisions]).toEqual(Array.from({ length: battle.shots.length + 3 }, (_, i) => i));
}

function expectedMatch({ id, fleets, shots }: Battle, seat: Seat | null, revision: number) {
    const fired = shots.slice(0, Math.max(0, revision - 2));
    const history = ['Navy deployed', 'Gold deployed'].slice(0, revision);
    for (const [index, { cell, mark }] of fired.entries()) {
        history.push((index % 2 ? 'Gold ' : 'Navy ') + coordinate(cell) + ' · ' + mark);
    }
    const outcome = fired.length === 33 ? { result: { winner: 0, reason: 'Navy sank all five ships.' } } : {};
    const position = {
        side: revision % 2,
        settingUp: revision < 2,
        ...(seat === null ? {} : { fleet: revision > seat ? fleets[seat].fleet : [] }),
        shots: fired.filter((_, index) => index % 2 === (seat ?? 0)),
        incoming: fired.filter((_, index) => index % 2 !== (seat ?? 0)),
        ...outcome
    };
    return { id, position, history, revision, ...outcome };
}
