import { expect, test, type Browser, type Page } from '@playwright/test';

import { CardPlayers } from '../../rallar-cards/browser/card-players.ts';
import { dealAndCheck, handButtons, passCards, playTrick, readHand } from '../../rallar-cards/browser/hand.ts';
import { beaconCourses, courseNames, type BeaconCourse } from '../../rallar-party/public-description.ts';
import { host, join, pairTelevision, playCheckers, takeSeat } from '../browser/evening.ts';

import { playBeaconCourt } from './beacon.ts';
import { playReunion, playSmallTrivia, seatFriends } from './reunion.ts';

interface EveningPages {
    readonly tv: Page;
    readonly guests: readonly Page[];
}

const cardsOrigin = 'http://127.0.0.1:5381';

test('all game routes require guest authorization on the shared API', async ({ request }) => {
    for (
        const application of [
            'rallar-party',
            'rallar-party-sketch'
        ]
    ) {
        const response = await request.get('/api/games/' + application + '/default/unassigned');
        expect(response.status()).toBe(401);
    }
});

test('six players reunite for Trivia, swap courts and recover after a Cards outage', async ({ browser, page }) => {
    test.setTimeout(1500000);
    const { tv, guests } = await gather(browser, page);
    try {
        const [bea, cam, dan, eli, finn] = guests;
        const cardRequests: string[] = [];
        for (const player of [page, ...guests]) {
            player.on('request', (request) => {
                if (request.url().includes('/api/games/rallar-cards')) {
                    cardRequests.push(request.url());
                }
            });
        }
        const { totals, identities } = await recordPlayers([page, ...guests]);
        await tv.goto('/');
        await tv.getByRole('link', { name: 'Show on TV' }).click();
        for (const round of [1, 2]) {
            const [organizer, opponent] = round === 1 ? [page, bea] : [cam, dan];
            const players = round === 1 ? [cam, dan, eli, finn] : [page, bea, eli, finn];
            await organizer.getByText('Pair TV').click();
            await pairTelevision(organizer, tv);
            await expectTableRounds(tv, round, round);
            await takeSeat(organizer, 'Checkers');
            await takeSeat(opponent, 'Checkers');
            for (const player of players) {
                await takeSeat(player, 'Hearts');
            }
            await expect(tv.getByText('2 of 2 seats taken')).toBeVisible();
            await expect(tv.getByText('4 of 4 seats taken')).toBeVisible();
            if (round === 1) {
                await playFirstTrick(players);
                await reconnectPhone(players[0], players[1]);
            }
            else {
                await interruptCards(players);
            }

            const { winner } = await playCheckers(organizer, opponent);
            await organizer.getByRole('button', { name: 'Collect Checkers result' }).click();
            await expect(organizer.getByText('Checkers result agreed by the players')).toBeVisible();
            await expect(organizer.getByText('4 of 4 seats taken')).toBeVisible();
            totals.set(winner, totals.get(winner)! + 1);
            if (round === 1) {
                const points = await finishHearts(players);
                for (const [index, player] of players.entries()) {
                    totals.set(player, points[index]);
                }
                await organizer.getByRole('button', { name: 'Collect Hearts result' }).click();
                await expect(organizer.getByText('Hearts result agreed by the players')).toBeVisible();
                await expect(tv.getByText('Result agreed')).toHaveCount(2);
                await organizer.getByRole('button', { name: 'Release Hearts' }).click();
                await leaveReleasedTable(players[3]);
            }
            else {
                for (const player of players) {
                    await player.unroute(cardsOrigin + '/**');
                }
                await playFirstTrick(players);
                for (const player of players) {
                    await expect(player.getByText('Last trick', { exact: true })).toBeVisible();
                    await returnFromHearts(player);
                }
                await organizer.getByRole('button', { name: 'Abandon Hearts' }).click();
                await organizer.getByRole('button', { name: 'Confirm abandonment' }).click();
            }
            await expect(tv.getByText('0 of 4 seats taken')).toBeVisible();
            await expect(tv.getByText('Result agreed')).toHaveCount(1);
            await organizer.getByRole('button', { name: 'Release Checkers' }).click();
            await expect(tv.getByText('0 of 2 seats taken')).toBeVisible();
            await expect(tv.getByText(/^Result /)).toHaveCount(0);
            await expectTableRounds(tv, round + 1, round);
            if (round === 1) {
                await test.step('Reunite both tables for Trivia', () => playReunion([page, ...guests], tv, totals));
            }

            await organizer.reload();
            await expectEveningPoints(totals, identities);
            if (round === 1) {
                await page.getByRole('button', { name: /Offer hosting to Cam/ }).click();
                await cam.getByRole('button', { name: 'Accept hosting' }).click();
                await expect(page.getByText('You joined as a guest.')).toBeVisible();
                await expect(cam.getByText('You are hosting.')).toBeVisible();
                await expect(tv.getByText('TV disconnected')).toBeVisible();
                await expect(tv.getByRole('article')).toHaveCount(0);
                await tv.getByRole('button', { name: 'New code' }).click();
            }
        }
        expect(cardRequests).toEqual([]);
    }
    finally {
        await Promise.all([tv, ...guests].map((guest) => guest.close()));
    }
});

test('two people play Trivia to the end while a latecomer and an absent player hold seats', async ({ browser, page }) => {
    const { tv, guests } = await gather(browser, page);
    try {
        const [bea, cam, dan, eli] = guests;
        await playSmallTrivia([page, bea, cam, dan, eli]);
    }
    finally {
        await Promise.all([tv, ...guests].map((player) => player.close()));
    }
});

for (const course of beaconCourses) {
    test(course + ' six racers return, collect once and release the typing court', async ({ browser, page }) => {
        const { tv, guests } = await gather(browser, page, course);
        try {
            const players = [page, ...guests];
            await tv.goto('/');
            await tv.getByRole('link', { name: 'Show on TV' }).click();
            await page.getByText('Pair TV').click();
            await pairTelevision(page, tv);
            await expect(tv.getByRole('heading', { name: 'Beacon Dash · ' + courseNames[course] })).toBeVisible();
            const { totals, identities } = await recordPlayers(players);
            if (course === 'en') {
                await test.step('Collect and release Trivia before opening Beacon Dash', async () => {
                    await playReunion(players, tv, totals);
                    await expectTableRounds(tv, 1, 2);
                    await expectEveningPoints(totals, identities);
                });
            }
            await test.step('Start with six racers, finish all heats and release the court', () =>
                playBeaconCourt(players, tv, totals));
            await page.reload();
            await expectEveningPoints(totals, identities);
        }
        finally {
            await Promise.all([tv, ...guests].map((player) => player.close()));
        }
    });
}

async function recordPlayers(players: readonly Page[]) {
    const totals = new Map<Page, number>();
    const identities = new Map<Page, string>();
    for (const player of players) {
        identities.set(player, await readIdentity(player));
        totals.set(player, 0);
    }
    return { totals, identities };
}

async function expectEveningPoints(totals: ReadonlyMap<Page, number>, identities: ReadonlyMap<Page, string>) {
    for (const [player, points] of totals) {
        await expect(player.getByText('Evening points · ' + points, { exact: true })).toBeVisible();
        expect(await readIdentity(player) === identities.get(player)).toBe(true);
    }
}

async function gather(browser: Browser, page: Page, course?: BeaconCourse): Promise<EveningPages> {
    await host(page, course);
    await page.getByText('Invite players').click();
    const invitation = await page.getByLabel('Private link').inputValue();
    const tv = await browser.newPage();
    const guests: Page[] = [];
    for (const name of ['Bea', 'Cam', 'Dan', 'Eli', 'Finn']) {
        const guest = await browser.newPage({ viewport: { width: 390, height: 800 } });
        guests.push(guest);
        await join(guest, invitation, name);
    }
    return { tv, guests };
}

test('closing the evening cuts off Trivia before the question deadline', async ({ browser, page }) => {
    const { tv, guests } = await gather(browser, page);
    try {
        await tv.goto('/');
        await tv.getByRole('link', { name: 'Show on TV' }).click();
        await page.getByText('Pair TV').click();
        await pairTelevision(page, tv);
        await seatFriends([page, ...guests], tv);
        await page.getByRole('link', { name: 'Return to Game Night' }).click();
        await page.getByRole('button', { name: 'Close Game Night' }).click();
        await expect(guests[0].getByRole('radio').first()).toBeEnabled();
        await page.getByRole('button', { name: 'Confirm close' }).click();
        await expect(guests[0].getByText(/Checking your seat/)).toBeVisible();
        await expect(guests[0].getByRole('radio')).toHaveCount(0);
        await expect(tv.getByText('TV disconnected')).toBeVisible();
    }
    finally {
        await Promise.all([tv, ...guests].map((player) => player.close()));
    }
});

async function expectTableRounds(tv: Page, round: number, triviaRound: number) {
    const tables = tv.getByRole('article');
    const games = [
        ['Checkers', round],
        ['Hearts', round],
        ['Trivia', triviaRound],
        ['Beacon Dash · English', 1]
    ] as const;
    await expect(tables).toHaveCount(games.length);
    for (const [index, [game, expectedRound]] of games.entries()) {
        const table = tables.filter({ has: tv.getByRole('heading', { name: game, exact: true }) });
        const label = `Table ${index + 1} · Round ${expectedRound}`;
        await expect(table.getByText(label, { exact: true })).toBeVisible();
    }
}

async function readIdentity(player: Page) {
    return player.getByRole('paragraph').filter({ hasText: /#[A-Z0-9]{7}$/ }).innerText();
}

async function playFirstTrick(players: readonly Page[]) {
    for (const player of players) {
        await player.getByRole('button', { name: 'Open Hearts' }).click();
        await expect(player.getByText(/Waiting for four players|Deal cards/)).toBeVisible();
        expect(new URL(player.url()).origin).toBe(cardsOrigin);
        expect(new URL(player.url()).hash === '').toBe(true);
    }
    await dealAndCheck(players);
    await passCards(players, 1);
    await playTrick(players);
}

async function reconnectPhone(phone: Page, peer: Page) {
    await expect(phone.getByText('Last trick', { exact: true })).toBeVisible();
    await expect(handButtons(phone)).toHaveCount(12);
    const hand = await readHand(phone);
    const game = phone.url();
    await phone.context().setOffline(true);
    await phone.goto('about:blank');
    await expect(peer.getByText(/Another player is away/)).toBeVisible();
    await phone.context().setOffline(false);
    await phone.goto(game);
    await expect(phone.getByText('Last trick', { exact: true })).toBeVisible();
    await phone.reload();
    await expect(phone.getByText('Last trick', { exact: true })).toBeVisible();
    await expect(peer.getByText(/Another player is away/)).toHaveCount(0);
    await expect(handButtons(phone)).toHaveCount(12);
    expect(await readHand(phone)).toEqual(hand);
}

async function interruptCards(players: readonly Page[]) {
    for (const player of players) {
        await player.route(cardsOrigin + '/**', (route) => route.fulfill({ status: 503, body: 'Cards unavailable' }));
        await player.getByRole('button', { name: 'Open Hearts' }).click();
        await expect(player.getByText('Cards unavailable')).toBeVisible();
        await player.goBack();
        await expect(player.getByRole('button', { name: 'Open Hearts' })).toBeEnabled();
    }
}

/** Plays the match to its end. The last player stays in Cards, the others return. Answers each player's points. */
async function finishHearts(players: readonly Page[]) {
    const ranks = await (await CardPlayers.reload(players)).finishMatch();
    for (const player of players) {
        await expect(player.getByRole('button', { name: 'Play again' })).toHaveCount(0);
    }
    for (const player of players.slice(0, 3)) {
        await returnFromHearts(player);
    }
    return ranks.map((rank) => players.length - rank);
}

/** A released table takes the seat of a page that is still open, and that page says so. */
async function leaveReleasedTable(player: Page) {
    await expect(player.getByText('Your seat at this table has ended.')).toBeVisible();
    await expect(handButtons(player)).toHaveCount(0);
    await player.getByRole('link', { name: 'Return to Game Night' }).click();
    await expect(player.getByText('0 of 4 seats taken')).toBeVisible();
}

async function returnFromHearts(player: Page) {
    await player.getByRole('link', { name: 'Return to Game Night' }).click();
    await expect(player.getByText('4 of 4 seats taken')).toBeVisible();
    expect(new URL(player.url()).origin).toBe('http://127.0.0.1:5481');
    expect(new URL(player.url()).hash === '').toBe(true);
}
