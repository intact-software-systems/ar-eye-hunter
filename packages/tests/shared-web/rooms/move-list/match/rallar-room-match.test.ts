import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';

import { COURT_MATCH_ID } from '../../../../shared/to-court-room-snapshot.ts';
import { createWatchedRoom, PARTY_COURT, rankWinner, SimulatedCourt } from './simulated-match-list.ts';

let court: SimulatedCourt;

beforeEach(() => {
    court = new SimulatedCourt();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const valuesOf = (name: string) => court.view(name).moves.map(({ value }) => value);

it('opens the list once every player is present, then plays', async () => {
    court.open('ada');
    await court.advance(60_000);
    expect(court.view('ada')).toMatchObject({ status: 'waiting-for-players', seat: null, moves: [] });
    expect(court.sent).toEqual([]);
    court.open('ben');
    await court.advance(1_000);
    expect(court.view('ada')).toMatchObject({ status: 'playing', isConnected: true, isFull: true, seat: 1 });
    expect(court.view('ben')).toMatchObject({ status: 'playing', isConnected: true, isFull: true, seat: 2 });
    await court.play('ben', 'first');
    await court.play('ada', 'second');
    for (const name of ['ada', 'ben']) {
        expect(valuesOf(name)).toEqual(['first', 'second']);
        expect(court.view(name).ownMove).toBeNull();
    }
});

it('repeats an opening and a report until the server takes them, and a quiet match asks for nothing', async () => {
    const pages = [court.open('ada'), court.open('ben')];
    pages.forEach((page) => page.connection = 'unreachable');
    await court.advance(20_000);
    expect(court.view('ada').status).toBe('opening');
    pages.forEach((page) => page.connection = 'answers');
    await court.advance(31_000);
    expect(court.view('ada').status).toBe('playing');
    await court.play('ada', 'first');
    const quiet = court.sent.length;
    await court.advance(600_000);
    expect(court.sent).toHaveLength(quiet);
});

it('plays on while the other player is away, who then finds the whole match', async () => {
    await court.openBoth();
    await court.play('ada', 'first');
    court.close('ben');
    await court.advance(600_000);
    expect(court.view('ada')).toMatchObject({ status: 'playing', isFull: false, isConnected: true });
    await court.play('ada', 'second');
    court.close('ada');
    await court.advance(600_000);
    court.open('ben');
    await court.advance(1_000);
    expect(court.view('ben')).toMatchObject({ status: 'playing', isFull: false, seat: 2 });
    expect(valuesOf('ben')).toEqual(['first', 'second']);
    await court.play('ben', 'third');
    court.open('ada');
    await court.advance(1_000);
    expect(valuesOf('ada')).toEqual(['first', 'second', 'third']);
});

it('sends an unanswered move again under its request id, so it counts once', async () => {
    const [ada] = await court.openBoth();
    ada.connection = 'unreachable';
    await court.play('ada', 'first');
    expect(court.view('ada')).toMatchObject({ ownMove: 'unanswered', moves: [] });
    await court.play('ada', 'another');
    ada.connection = 'loses-answers';
    await court.advance(20_000);
    ada.connection = 'answers';
    await court.advance(31_000);
    const sent = court.sentBy('ada', 'append');
    expect(sent.length).toBeGreaterThan(1);
    expect(new Set(sent.map(({ requestId }) => requestId)).size).toBe(1);
    for (const name of ['ada', 'ben']) {
        expect(valuesOf(name)).toEqual(['first']);
    }
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null });
});

it('waits without a request while the connection is lost, and goes on by itself', async () => {
    const [ada] = await court.openBoth();
    ada.setSocketOpen(false);
    await court.play('ada', 'first');
    await court.advance(600_000);
    expect(court.view('ada')).toMatchObject({ status: 'playing', isConnected: false, ownMove: 'sending' });
    expect(court.sentBy('ada', 'append')).toEqual([]);
    ada.setSocketOpen(true);
    await court.advance(1_000);
    expect(court.view('ada')).toMatchObject({ isConnected: true, ownMove: null });
    expect(valuesOf('ben')).toEqual(['first']);
});

it('sends a move again once the server sees the page in the room', async () => {
    const [ada] = await court.openBoth();
    ada.isPresent = false;
    await court.play('ada', 'first');
    expect(court.view('ada')).toMatchObject({ ownMove: 'unanswered', refusal: null });
    ada.isPresent = true;
    await court.advance(2_000);
    expect(valuesOf('ben')).toEqual(['first']);
    expect(court.view('ada').ownMove).toBeNull();
});

it('says that another move came first', async () => {
    const [ada, ben] = await court.openBoth();
    ada.match.play('from ada');
    ben.match.play('from ben');
    await court.advance(1_000);
    expect(valuesOf('ada')).toEqual(['from ada']);
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null });
    expect(court.view('ben')).toMatchObject({ ownMove: null, refusal: 'number-conflict' });
    await court.play('ben', 'from ben');
    expect(valuesOf('ada')).toEqual(['from ada', 'from ben']);
    expect(court.view('ben').refusal).toBeNull();
});

describe('what the page knows of its player', () => {
    it('can play while the match goes on, the page is connected, it has a seat and no change is on its way', async () => {
        court = new SimulatedCourt(createWatchedRoom(['ada', 'ben'], 2));
        const ada = court.open('ada');
        expect(court.view('ada').canPlay).toBe(false);
        court.open('ben');
        court.open('eve');
        await court.advance(1_000);
        const canPlay = () => court.view('ada').canPlay;
        expect([canPlay(), court.view('eve').canPlay]).toEqual([true, false]);
        ada.connection = 'unreachable';
        await court.play('ada', 'first');
        expect(canPlay()).toBe(false);
        ada.connection = 'answers';
        await court.advance(31_000);
        expect(canPlay()).toBe(true);
        ada.setSocketOpen(false);
        expect(canPlay()).toBe(false);
        ada.setSocketOpen(true);
        expect(canPlay()).toBe(true);
        await court.play('ada', 'won');
        expect(canPlay()).toBe(false);
    });

    it('names the present players in the order of the seats, and says who watches once it knows the room', async () => {
        court = new SimulatedCourt(createWatchedRoom(['ada', 'ben'], 6));
        const ada = court.open('ada');
        court.open('ben');
        court.open('eve');
        expect(court.view('ada')).toMatchObject({ presentPlayerIds: ['ada', 'ben'], isWatching: false });
        expect(court.view('eve')).toMatchObject({ presentPlayerIds: ['ada', 'ben'], isWatching: true });
        ada.setInRoom(false);
        expect(court.view('eve')).toMatchObject({ presentPlayerIds: ['ben'], isWatching: true });
    });

    it('keeps who was there and who watches through an outage in which the browser forgets the room', async () => {
        court = new SimulatedCourt(createWatchedRoom(['ada', 'ben', 'cleo'], 6));
        const known = vi.spyOn(court, 'snapshot', 'get').mockReturnValue(undefined!);
        ['ada', 'ben', 'eve'].forEach((name) => court.open(name, { matchId: null, minimumPlayers: 2 }));
        await court.advance(1_000);
        expect(court.view('ada')).toMatchObject({ presentPlayerIds: [], isWatching: null, canStart: false });
        known.mockRestore();
        court.tellRoomChange();
        const forgotten = vi.spyOn(court, 'snapshot', 'get').mockReturnValue(undefined!);
        court.tellRoomChange();
        expect(court.view('ada')).toMatchObject({ presentPlayerIds: ['ada', 'ben'], isWatching: false, canStart: false });
        expect(court.view('eve')).toMatchObject({ presentPlayerIds: ['ada', 'ben'], isWatching: true });
        forgotten.mockRestore();
        court.open('cleo', { matchId: null, minimumPlayers: 2 });
        expect(court.view('ada')).toMatchObject({ presentPlayerIds: ['ada', 'ben', 'cleo'], canStart: true });
    });
});

describe('a move for any place', () => {
    it('counts with one request each when both players send at the same moment', async () => {
        const [ada, ben] = await court.openBoth();
        ada.match.playAnywhere('from ada');
        ben.match.playAnywhere('from ben');
        await court.advance(1_000);
        for (const name of ['ada', 'ben']) {
            expect(valuesOf(name)).toEqual(['from ada', 'from ben']);
            expect(court.view(name)).toMatchObject({ ownMove: null, refusal: null });
            expect(court.sentBy(name, 'append')).toHaveLength(1);
        }
    });

    it('goes out again under its request id after a lost answer, and other moves do not end its wait', async () => {
        const [ada] = await court.openBoth();
        ada.connection = 'unreachable';
        ada.match.playAnywhere('from ada');
        await court.play('ben', 'from ben');
        expect(court.view('ada')).toMatchObject({ ownMove: 'unanswered', refusal: null });
        ada.connection = 'answers';
        await court.advance(31_000);
        expect(valuesOf('ben')).toEqual(['from ben', 'from ada']);
        expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null });
        expect(new Set(court.sentBy('ada', 'append').map(({ requestId }) => requestId)).size).toBe(1);
    });

    it('counts again when the player sends the same value again, also after a lost answer', async () => {
        const [ada] = await court.openBoth();
        ada.match.playAnywhere('roll');
        await court.advance(100);
        ada.connection = 'loses-answers';
        ada.match.playAnywhere('roll');
        await court.advance(100);
        ada.connection = 'answers';
        expect(court.view('ada').ownMove).toBeNull();
        ada.match.playAnywhere('roll');
        await court.advance(5_000);
        expect(valuesOf('ben')).toEqual(['roll', 'roll', 'roll']);
        expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null });
    });
});

it('sends the next move although the answer to an overtaken one comes late', async () => {
    const [ada, ben] = await court.openBoth();
    const answer = Promise.withResolvers<void>();
    ada.heldAnswer = answer.promise;
    ben.match.play('from ben');
    ada.match.play('overtaken');
    await court.advance(100);
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: 'number-conflict' });
    await court.play('ada', 'next');
    ada.heldAnswer = null;
    answer.resolve();
    await court.advance(1_000);
    expect(valuesOf('ben')).toEqual(['from ben', 'next']);
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null });
});

it('says that a move from the player’s other tab came first', async () => {
    await court.openBoth();
    court.decide({ by: 'ada', change: { action: 'append', listId: COURT_MATCH_ID, expectedNumber: 1, value: 'other tab' } });
    await court.play('ada', 'this tab');
    expect(valuesOf('ada')).toEqual(['other tab']);
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: 'number-conflict' });
});

it('sends a change under a new request id once the server gave up on the earlier one', async () => {
    const pages = [court.open('ada'), court.open('ben')];
    const [ada, ben] = pages;
    pages.forEach((page) => page.connection = 'exhausts-retries');
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('opening');
    pages.forEach((page) => page.connection = 'answers');
    await court.advance(31_000);
    expect(court.view('ada').status).toBe('playing');

    ada.connection = 'exhausts-retries';
    await court.play('ada', 'won');
    expect(court.view('ada').ownMove).toBe('unanswered');
    ada.connection = 'answers';
    ben.connection = 'exhausts-retries';
    await court.advance(2_000);
    expect(valuesOf('ada')).toEqual(['won']);
    expect(court.view('ben').status).toBe('reporting');
    ben.connection = 'answers';
    await court.advance(31_000);
    expect(court.view('ben').status).toBe('agreed');
});

it('does not call a move refused that the list has', async () => {
    const [ada] = await court.openBoth();
    ada.hearsNotices = false;
    ada.connection = 'loses-answers';
    await court.play('ada', 'first');
    ada.connection = 'exhausts-retries';
    await court.advance(1_000);
    ada.connection = 'answers';
    await court.advance(10_000);
    ada.read();
    expect(valuesOf('ada')).toEqual(['first']);
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null });
});

it('starts the waits over for another change, and drops the wait of the earlier one', async () => {
    const [ada] = await court.openBoth();
    ada.connection = 'unreachable';
    await court.play('ada', 'overtaken');
    await court.advance(4_500);
    // Sent at 0, 1 and 3 seconds; the next wait ends at 7.
    expect(court.sentBy('ada', 'append')).toHaveLength(3);
    await court.play('ben', 'from ben');
    await court.advance(1_900);
    await court.play('ada', 'next');
    await court.advance(800);
    const sentNext = () => court.sentBy('ada', 'append').slice(3).map(({ change }) => change);
    const next = { action: 'append', listId: COURT_MATCH_ID, expectedNumber: 2, value: 'next' };
    expect(sentNext()).toEqual([next]);
    ada.connection = 'answers';
    await court.advance(300);
    expect(sentNext()).toEqual([next, next]);
    expect(valuesOf('ben')).toEqual(['from ben', 'next']);
});

it('takes no move after the match is over', async () => {
    await court.openBoth();
    await court.play('ada', 'won');
    await court.advance(1_000);
    await court.play('ada', 'late');
    expect(court.view('ada')).toMatchObject({ status: 'agreed', ownMove: null });
    expect(valuesOf('ada')).toEqual(['won']);
});

it('tells a page that has not read the list yet from one that lost its connection', async () => {
    const ada = court.open('ada');
    expect(court.view('ada')).toMatchObject({ hasRead: false, isConnected: false });
    await court.advance(1_000);
    expect(court.view('ada')).toMatchObject({ hasRead: true, isConnected: true });
    ada.setSocketOpen(false);
    expect(court.view('ada')).toMatchObject({ hasRead: true, isConnected: false });
});

it('says why the list cannot be read until it can again', async () => {
    const [ada] = await court.openBoth();
    await court.play('ben', 'first');
    ada.failRead('The room is gone.');
    expect(court.view('ada')).toMatchObject({ isConnected: false, error: 'The room is gone.' });
    expect(valuesOf('ada')).toEqual(['first']);
    ada.read();
    expect(court.view('ada')).toMatchObject({ isConnected: true, error: null });
});

it('reports once by itself from each page, with the standings in seat order', async () => {
    await court.openBoth();
    await court.play('ben', 'won');
    await court.advance(300_000);
    for (const name of ['ada', 'ben']) {
        expect(court.view(name).status).toBe('agreed');
        expect(court.sentBy(name, 'report').map(({ change }) => change)).toEqual([{
            action: 'report',
            listId: COURT_MATCH_ID,
            lastNumber: 1,
            value: { standings: [{ principalId: 'ada', rank: 2 }, { principalId: 'ben', rank: 1 }] }
        }]);
    }
});

it('shows a missing report until the other player comes back, and reports again after a later move', async () => {
    await court.openBoth();
    court.close('ben');
    await court.play('ada', 'won');
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('report-missing');
    court.decide({ by: 'ada', change: { action: 'append', listId: COURT_MATCH_ID, expectedNumber: 2, value: 'late' } });
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('report-missing');
    court.open('ben');
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('agreed');
    expect(court.view('ben').status).toBe('agreed');
});

it('shows different reports', async () => {
    court.open('ada');
    court.open('ben', { computeRanks: (moves, list) => rankWinner(moves, list) && [1, 1] });
    await court.advance(1_000);
    await court.play('ada', 'won');
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('disputed');
    expect(court.view('ben').status).toBe('disputed');
});

it('gives the rules the id and the opening time of the list, for a game that derives its start from them', async () => {
    const computeRanks: RoomMatchRules['computeRanks'] = (moves, { listId, openedAtEpochMs }) =>
        moves.some(({ value }) => value === `${listId}:${openedAtEpochMs}`) ? [1, 1] : null;
    court.open('ada', { computeRanks });
    court.open('ben', { computeRanks });
    await court.advance(1_000);
    await court.play('ada', `${COURT_MATCH_ID}:0`);
    expect(court.view('ada').status).toBe('playing');
    await court.play('ada', `${COURT_MATCH_ID}:${court.record!.openedAtEpochMs}`);
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('agreed');
});

it('plays no list of other rules', async () => {
    await court.openBoth();
    court.record = { ...court.record!, rulesId: 'rules@2' };
    court.close('ada');
    court.open('ada');
    await court.advance(1_000);
    const sent = court.sent.length;
    await court.play('ada', 'won');
    expect(court.view('ada').status).toBe('rules-differ');
    expect(court.sent).toHaveLength(sent);
});

it('tells a listener only what changed, and nothing once it is closed', async () => {
    const [ada] = await court.openBoth();
    const views: object[] = [];
    ada.match.onChange((view) => views.push(view));
    ada.roomListeners.forEach((listener) => listener());
    expect(views).toEqual([]);
    await court.play('ben', 'first');
    expect(views).toEqual([ada.match.getView()]);
    ada.match.close();
    await court.play('ben', 'second');
    expect(views).toHaveLength(1);
});

it('never asks for the list from the page of a spectator', async () => {
    court = new SimulatedCourt(createWatchedRoom(['ada', 'ben'], 2));
    const [ada, ben] = [court.open('ada'), court.open('ben')];
    [ada, ben].forEach((page) => page.connection = 'unreachable');
    court.open('eve');
    await court.advance(60_000);
    expect(court.view('eve')).toMatchObject({ status: 'opening', seat: null });
    [ada, ben].forEach((page) => page.connection = 'answers');
    await court.advance(31_000);
    await court.play('eve', 'won');
    await court.play('ada', 'won');
    await court.advance(1_000);
    expect(court.view('eve')).toMatchObject({ status: 'agreed', seat: null });
    expect(court.sent.filter(({ by }) => by === 'eve')).toEqual([]);
});

describe('a match that a player starts', () => {
    const rules = { minimumPlayers: 2 };
    const openPages = (...names: string[]) => names.map((name) => court.open(name, rules));

    beforeEach(() => {
        court = new SimulatedCourt(PARTY_COURT);
    });

    it('waits for its start, also in a room that is full', async () => {
        court = new SimulatedCourt(createWatchedRoom(['ada', 'ben'], 2));
        openPages('ada');
        await court.advance(1_000);
        expect(court.view('ada')).toMatchObject({ status: 'waiting-for-players', canStart: false });
        await court.start('ada');
        openPages('ben', 'eve');
        await court.advance(600_000);
        for (const [name, canStart] of [['ada', true], ['ben', true], ['eve', false]] as const) {
            expect(court.view(name)).toMatchObject({ status: 'waiting-for-start', canStart, seat: null, list: null });
        }
        await court.start('eve');
        expect(court.sent).toEqual([]);
        await court.start('ben');
        expect(court.view('ada')).toMatchObject({
            status: 'playing',
            canStart: false,
            seat: 1,
            list: { listId: COURT_MATCH_ID, openedAtEpochMs: court.record!.openedAtEpochMs, seats: [{ principalId: 'ada' }, { principalId: 'ben' }] }
        });
    });

    it('plays with fewer players than places, and a page without a seat only watches', async () => {
        openPages('ada', 'ben');
        await court.advance(1_000);
        await court.start('ada');
        openPages('cleo');
        await court.advance(1_000);
        expect(court.view('cleo')).toMatchObject({ status: 'playing', seat: null, canStart: false });
        await court.start('cleo');
        await court.play('cleo', 'won');
        await court.play('ben', 'won');
        await court.advance(1_000);
        for (const name of ['ada', 'ben', 'cleo']) {
            expect(court.view(name).status).toBe('agreed');
        }
        expect(court.sent.filter(({ by }) => by === 'cleo')).toEqual([]);
        expect(court.sentBy('ada', 'report')[0]?.change).toMatchObject({
            value: { standings: [{ principalId: 'ada', rank: 2 }, { principalId: 'ben', rank: 1 }] }
        });
    });

    it('needs as many players as the court and the app both ask for', async () => {
        court.open('ada', { minimumPlayers: 1 });
        court.open('ben', { minimumPlayers: 3 });
        await court.advance(1_000);
        expect(court.view('ada').canStart).toBe(true);
        expect(court.view('ben').canStart).toBe(false);
        court.close('ben');
        expect(court.view('ada').canStart).toBe(false);
    });

    it('opens one list for two players who start together', async () => {
        const [ada, ben] = openPages('ada', 'ben');
        await court.advance(1_000);
        ada.match.start();
        ben.match.start();
        expect(court.view('ada')).toMatchObject({ status: 'opening', canStart: false });
        await court.advance(1_000);
        expect(court.sent.map(({ by, change }) => [by, change.action])).toEqual([['ada', 'open'], ['ben', 'open']]);
        expect(court.view('ada')).toMatchObject({ status: 'playing', seat: 1, refusal: null });
        expect(court.view('ben')).toMatchObject({ status: 'playing', seat: 2, refusal: null });
    });

    it('sends an unanswered start again under its request id', async () => {
        const [ada] = openPages('ada', 'ben');
        await court.advance(1_000);
        ada.hearsNotices = false;
        ada.connection = 'loses-answers';
        await court.start('ada');
        await court.start('ada');
        expect(court.view('ada').status).toBe('opening');
        await court.advance(5_000);
        ada.connection = 'answers';
        await court.advance(31_000);
        const sent = court.sentBy('ada', 'open');
        expect(sent.length).toBeGreaterThan(1);
        expect(new Set(sent.map(({ requestId }) => requestId)).size).toBe(1);
        ada.read();
        expect(court.view('ada')).toMatchObject({ status: 'playing', seat: 1 });
    });

    it.each([
        {
            name: 'too few players are left',
            lose: () => court.close('ben'),
            restore: () => openPages('ben'),
            lapsed: { status: 'waiting-for-players', canStart: false }
        },
        {
            name: 'the page loses its connection',
            lose: () => court.pages.get('ada')!.setSocketOpen(false),
            restore: () => court.pages.get('ada')!.setSocketOpen(true),
            lapsed: { isConnected: false, canStart: false }
        },
        {
            name: 'the page cannot read the list',
            lose: () => court.pages.get('ada')!.failRead('The list is out of reach.'),
            restore: () => court.pages.get('ada')!.read(),
            lapsed: { status: 'waiting-for-start', isConnected: false, canStart: false }
        },
        {
            name: 'its player is no longer in the room',
            lose: () => {
                openPages('cleo');
                court.pages.get('ada')!.setInRoom(false);
            },
            restore: () => court.pages.get('ada')!.setInRoom(true),
            lapsed: { status: 'waiting-for-start', canStart: false }
        }
    ])('gives up an unanswered start once $name', async ({ lose, restore, lapsed }) => {
        const [ada] = openPages('ada', 'ben');
        await court.advance(1_000);
        ada.connection = 'unreachable';
        await court.start('ada');
        expect(court.view('ada').status).toBe('opening');
        lose();
        expect(court.view('ada')).toMatchObject({ ...lapsed, refusal: null });
        ada.connection = 'answers';
        await court.advance(1_800_000);
        restore();
        await court.advance(60_000);
        expect(court.view('ada')).toMatchObject({ status: 'waiting-for-start', canStart: true });
        expect(court.record).toBeNull();
        await court.start('ada');
        expect(court.view('ada').status).toBe('playing');
    });

    it('gives up an unanswered start once the room has another list', async () => {
        court = new SimulatedCourt(createWatchedRoom(['ada', 'ben'], 2));
        const [ada] = openPages('ada', 'ben');
        await court.advance(1_000);
        ada.connection = 'unreachable';
        await court.start('ada');
        court.decide({ by: 'ben', change: { action: 'open', listId: 'another-list', rulesId: 'rules@1' } });
        ada.connection = 'answers';
        await court.advance(60_000);
        expect(court.view('ada')).toMatchObject({ status: 'waiting-for-start', canStart: true, refusal: null });
        expect(court.sentBy('ada', 'open')).toHaveLength(1);
    });

    it('says why a start was refused, and does not start later by itself', async () => {
        const [, ben] = openPages('ada', 'ben');
        await court.advance(1_000);
        // The server already knows that ben left, and the page does not.
        ben.isPresent = false;
        await court.start('ada');
        expect(court.view('ada')).toMatchObject({ status: 'waiting-for-start', refusal: 'players-missing' });
        court.close('ben');
        expect(court.view('ada')).toMatchObject({ status: 'waiting-for-players', canStart: false, refusal: 'players-missing' });
        openPages('ben');
        await court.advance(600_000);
        expect(court.view('ada')).toMatchObject({ status: 'waiting-for-start', canStart: true });
        expect(court.sent).toHaveLength(1);
        await court.start('ben');
        expect(court.view('ada')).toMatchObject({ status: 'playing', refusal: null });
    });

    it.each([
        ['before', async () => {}],
        ['after', async (answer: () => void) => answer()]
    ])('decides a new start anew, when it goes out %s the answer to the lapsed one came', async (_when, answerFirst) => {
        const [ada, ben] = openPages('ada', 'ben');
        await court.advance(1_000);
        const answer = Promise.withResolvers<void>();
        ada.heldAnswer = answer.promise;
        ada.connection = 'loses-answers';
        ben.isPresent = false;
        await court.start('ada');
        ada.setSocketOpen(false);
        await answerFirst(answer.resolve);
        await court.advance(100);
        ada.connection = 'answers';
        ben.isPresent = true;
        ada.setSocketOpen(true);
        const refusals: RoomMatchView['refusal'][] = [];
        ada.match.onChange(({ refusal }) => refusals.push(refusal));
        await court.start('ada');
        ada.heldAnswer = null;
        answer.resolve();
        await court.advance(5_000);
        expect(refusals.filter((refusal) => refusal !== null)).toEqual([]);
        expect(court.view('ada')).toMatchObject({ status: 'playing', seat: 1 });
    });
});
