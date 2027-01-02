import { beforeEach, expect, it, vi } from 'vitest';

import { COURT_MATCH_ID } from '../../../../shared/to-court-room-snapshot.ts';
import { rankWinner, SimulatedCourt } from './simulated-match-list.ts';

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

it('shows both pages the same roll, drawn once also when the answer of the move that asked for it was lost', async () => {
    const [ada] = await court.openBoth();
    const roll = { dice: 2, sides: 6 };
    ada.connection = 'loses-answers';
    ada.hearsNotices = false;
    ada.match.play('go', { roll });
    await court.advance(1_000);
    expect(court.view('ada')).toMatchObject({ ownMove: 'unanswered', moves: [] });
    ada.connection = 'answers';
    await court.advance(31_000);
    ada.read();
    const [move] = court.view('ben').moves;
    expect(move).toMatchObject({ seat: 1, value: 'go', roll, rolled: [expect.any(Number), expect.any(Number)] });
    expect(court.view('ben').moves).toHaveLength(1);
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: null, moves: [move] });
    expect(new Set(court.sentBy('ada', 'append').map(({ requestId }) => requestId)).size).toBe(1);
});

it('does not take a move with another roll for its own', async () => {
    const [ada] = await court.openBoth();
    ada.hearsNotices = false;
    const change = { action: 'append', listId: COURT_MATCH_ID, expectedNumber: 1, value: 'go', roll: { dice: 1, sides: 6 } } as const;
    court.decide({ by: 'ada', change });
    ada.match.play('go', { roll: { dice: 2, sides: 6 } });
    await court.advance(1_000);
    ada.read();
    expect(court.view('ada')).toMatchObject({ ownMove: null, refusal: 'number-conflict', moves: [{ roll: { dice: 1 } }] });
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
    court.open('ben', { computeRanks: (moves) => rankWinner(moves) && [1, 1] });
    await court.advance(1_000);
    await court.play('ada', 'won');
    await court.advance(1_000);
    expect(court.view('ada').status).toBe('disputed');
    expect(court.view('ben').status).toBe('disputed');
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
