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
    court.open('ben', (moves) => rankWinner(moves) && [1, 1]);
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
