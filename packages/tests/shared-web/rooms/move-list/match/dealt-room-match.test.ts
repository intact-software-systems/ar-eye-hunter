import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SimulatedCourt, toPrivateRoomSnapshot } from './simulated-match-list.ts';

const PLAYERS = ['ada', 'ben', 'cy', 'dot'];
const VALUES = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2', 'd1', 'd2'];
const DEAL = { values: VALUES, handSize: 2, pass: { count: 1, offset: 1 } };
/** The last deal counts, and the seat of the first `won` move wins. */
const RULES: Partial<RoomMatchRules> = {
    matchId: null,
    computeRanks: (moves) => {
        const winner = moves.find(({ value }) => value === 'won')?.seat;
        return winner === undefined ? null : PLAYERS.map((_, index) => index + 1 === winner ? 1 : 2);
    },
    findDeal: (moves) => moves.findLast(({ dealt }) => dealt)?.number ?? null
};

let room: SimulatedCourt;

beforeEach(() => {
    room = new SimulatedCourt(toPrivateRoomSnapshot(PLAYERS, 'eve'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

async function openAll() {
    const pages = PLAYERS.map((name) => room.open(name, RULES));
    await room.advance(1_000);
    return pages;
}

const sharesOf = (names = PLAYERS) => names.map((name) => room.view(name).share?.values ?? null);

describe('a match with hidden values', () => {
    it('reads its own share once after the deal and once after the passing', async () => {
        const pages = await openAll();
        expect(room.view('ada').share).toBeNull();
        pages[1].match.deal(DEAL);
        await room.advance(1_000);
        expect(sharesOf()).toEqual([['a1', 'a2'], ['b1', 'b2'], ['c1', 'c2'], ['d1', 'd2']]);
        for (const [index, value] of ['a1', 'b1', 'c1'].entries()) {
            pages[index].match.pass(1, [value]);
            await room.advance(1_000);
        }
        expect(sharesOf()).toEqual([['a1', 'a2'], ['b1', 'b2'], ['c1', 'c2'], ['d1', 'd2']]);
        pages[3].match.pass(1, ['d1']);
        await room.advance(600_000);
        expect(sharesOf()).toEqual([['a2', 'd1'], ['b2', 'a1'], ['c2', 'b1'], ['d2', 'c1']]);
        expect(pages.map(({ shareReads }) => shareReads)).toEqual([2, 2, 2, 2]);
    });

    it('takes four passes sent at once, and a pass whose answer was lost counts once', async () => {
        const pages = await openAll();
        pages[0].match.deal(DEAL);
        await room.advance(1_000);
        const [ada] = pages;
        ada.hearsNotices = false;
        ada.connection = 'loses-answers';
        pages.forEach(({ match }, index) => match.pass(1, [VALUES[2 * index]]));
        await room.advance(5_000);
        expect(room.view('ada').ownMove).toBe('unanswered');
        ada.connection = 'answers';
        ada.hearsNotices = true;
        await room.advance(10_000);
        expect(new Set(room.sentBy('ada', 'pass').map(({ requestId }) => requestId)).size).toBe(1);
        ada.read();
        await room.advance(1_000);
        expect(room.moves.filter(({ passed }) => passed)).toHaveLength(4);
        expect(room.view('ada')).toMatchObject({ ownMove: null, refusal: null, share: { values: ['a2', 'd1'], passed: ['a1'] } });
    });

    it('says nothing about a pass that the player’s other page sent first', async () => {
        const [ada] = await openAll();
        ada.match.deal(DEAL);
        await room.advance(1_000);
        ada.hearsNotices = false;
        room.decide({ by: 'ada', change: { action: 'pass', listId: room.record!.listId, deal: 1, values: ['a2'] } });
        ada.match.pass(1, ['a1']);
        await room.advance(60_000);
        expect(room.sentBy('ada', 'pass')).toHaveLength(1);
        expect(room.view('ada')).toMatchObject({ ownMove: null, refusal: null });
    });

    it('drops a deal that came second without a word, and says why a pass was refused', async () => {
        const [ada, ben] = await openAll();
        ada.match.deal(DEAL);
        ben.match.deal(DEAL);
        await room.advance(1_000);
        expect(room.moves).toHaveLength(1);
        expect(room.view('ben')).toMatchObject({ ownMove: null, refusal: null, share: { values: ['b1', 'b2'] } });
        ben.match.pass(1, ['a1']);
        await room.advance(1_000);
        expect(room.view('ben')).toMatchObject({ ownMove: null, refusal: 'values-not-held' });
    });

    it('sends what a move claims about the share, and says when the server refuses it', async () => {
        const [ada] = await openAll();
        ada.match.deal({ ...DEAL, pass: null });
        await room.advance(1_000);
        ada.match.play('x', { proof: { deal: 1, holds: ['b1'], lacks: [] } });
        await room.advance(1_000);
        expect(room.view('ada').refusal).toBe('values-not-held');
        const proof = { deal: 1, holds: ['a1'], lacks: ['b1'] };
        ada.match.play('x', { proof });
        await room.advance(1_000);
        expect(room.view('ben').moves[1]).toMatchObject({ seat: 1, value: 'x', proof });
        expect(room.view('ada').refusal).toBeNull();
    });

    it('reads the share again after a failed read, and when the page is back', async () => {
        const [ada] = await openAll();
        ada.match.deal(DEAL);
        ada.connection = 'unreachable';
        room.decide({ by: 'ben', change: { action: 'deal', listId: room.record!.listId, expectedNumber: 1, ...DEAL } });
        await room.advance(2_500);
        expect(room.view('ada').share).toBeNull();
        ada.connection = 'answers';
        await room.advance(5_000);
        expect(sharesOf(['ada'])).toEqual([['a1', 'a2']]);
        room.close('ada');
        room.open('ada', RULES);
        await room.advance(1_000);
        expect(sharesOf(['ada'])).toEqual([['a1', 'a2']]);
    });

    it('never shows an answer from before the passing ended', async () => {
        const pages = await openAll();
        const [ada] = pages;
        const answer = Promise.withResolvers<void>();
        ada.heldAnswer = answer.promise;
        pages[1].match.deal(DEAL);
        await room.advance(1_000);
        PLAYERS.forEach((by, index) => room.decide({ by, change: { action: 'pass', listId: room.record!.listId, deal: 1, values: [VALUES[2 * index]] } }));
        await room.advance(1_000);
        const shown: (readonly string[] | undefined)[] = [];
        ada.match.onChange(({ share }) => shown.push(share?.values));
        ada.heldAnswer = null;
        answer.resolve();
        await room.advance(1_000);
        expect(shown).toEqual([['a2', 'd1']]);
    });
});

describe('a match with a pile', () => {
    /** Each seat is dealt one value, and the pile is p1 to p4. */
    const PILE_DEAL = { values: ['a1', 'b1', 'c1', 'd1', 'p1', 'p2', 'p3', 'p4'], handSize: 1, pass: null };
    const TAKE = { take: { deal: 1, count: 1 } };

    async function openDealt() {
        const pages = await openAll();
        pages[0].match.deal(PILE_DEAL);
        await room.advance(1_000);
        return pages;
    }

    it('reads its own share again after its own take, and no other seat reads', async () => {
        const pages = await openDealt();
        pages[1].match.play('draw', TAKE);
        await room.advance(600_000);
        expect(room.moves[1]).toMatchObject({ seat: 2, value: 'draw', take: { deal: 1, count: 1 } });
        expect(sharesOf()).toEqual([['a1'], ['b1', 'p1'], ['c1'], ['d1']]);
        expect(pages.map(({ shareReads }) => shareReads)).toEqual([1, 2, 1, 1]);
    });

    it('shows the share after both of two takes in a row, also when the first read was still on its way', async () => {
        const [ada] = await openDealt();
        const answer = Promise.withResolvers<void>();
        ada.match.play('draw', TAKE);
        ada.heldAnswer = answer.promise;
        await room.advance(1_000);
        expect(room.view('ada').share).toBeNull();
        room.decide({ by: 'ada', change: { action: 'append', listId: room.record!.listId, expectedNumber: 3, value: 'draw', ...TAKE } });
        const shown: (readonly string[] | undefined)[] = [];
        ada.match.onChange(({ share }) => shown.push(share?.values));
        await room.advance(1_000);
        ada.heldAnswer = null;
        answer.resolve();
        await room.advance(1_000);
        expect(shown.filter((values) => values !== undefined)).toEqual([['a1', 'p1', 'p2']]);
    });

    it('shows what another page of the same player took, and everything after a reload', async () => {
        await openDealt();
        for (const expectedNumber of [2, 3]) {
            room.decide({ by: 'ada', change: { action: 'append', listId: room.record!.listId, expectedNumber, value: 'draw', ...TAKE } });
            await room.advance(1_000);
        }
        expect(sharesOf(['ada'])).toEqual([['a1', 'p1', 'p2']]);
        room.close('ada');
        const reloaded = room.open('ada', RULES);
        await room.advance(1_000);
        expect(sharesOf(['ada'])).toEqual([['a1', 'p1', 'p2']]);
        expect(reloaded.shareReads).toBe(1);
    });

    it('counts a take once after a lost answer, and tells that another entry with the same value came first', async () => {
        const [ada, ben] = await openDealt();
        ada.connection = 'loses-answers';
        ada.match.play('draw', TAKE);
        await room.advance(5_000);
        expect(room.view('ada')).toMatchObject({ ownMove: null, refusal: null });
        ada.connection = 'answers';
        await room.advance(60_000);
        expect(room.moves).toHaveLength(2);
        expect(sharesOf(['ada'])).toEqual([['a1', 'p1']]);

        ben.hearsNotices = false;
        room.decide({ by: 'ben', change: { action: 'append', listId: room.record!.listId, expectedNumber: 3, value: 'draw' } });
        ben.match.play('draw', TAKE);
        ben.read();
        await room.advance(1_000);
        expect(room.view('ben')).toMatchObject({ ownMove: null, refusal: 'number-conflict', share: { values: ['b1'] } });
    });

    it('says why a take was refused, and keeps the share', async () => {
        const [ada] = await openDealt();
        ada.match.play('draw', { take: { deal: 1, count: 5 } });
        await room.advance(1_000);
        expect(room.view('ada')).toMatchObject({ refusal: 'pile-empty', share: { values: ['a1'] } });
        expect(ada.shareReads).toBe(1);
    });
});

describe('a room that plays one match after another', () => {
    it('opens one next match for the same players, whoever asks', async () => {
        const pages = await openAll();
        pages[0].match.playAgain();
        await room.advance(1_000);
        expect(room.sent.filter(({ change }) => change.action === 'open').every(({ change }) => change.listId === 'match-first')).toBe(true);
        pages[0].match.deal({ ...DEAL, pass: null });
        await room.advance(1_000);
        pages[3].match.play('won');
        await room.advance(1_000);
        expect(PLAYERS.map((name) => room.view(name).status)).toEqual(Array(4).fill('agreed'));
        const finished = room.record!.openedAtEpochMs;
        pages[1].match.playAgain();
        pages[2].match.playAgain();
        await room.advance(1_000);
        expect(room.record).toMatchObject({ lastNumber: 0, seats: { length: 4 } });
        expect(room.record!.openedAtEpochMs).toBeGreaterThan(finished);
        for (const name of PLAYERS) {
            expect(room.view(name)).toMatchObject({ status: 'playing', moves: [], share: null, ownMove: null });
        }
        const opened = room.record!.listId;
        await room.advance(600_000);
        expect(room.record!.listId).toBe(opened);
    });

    it('never shows a share of the match before', async () => {
        const pages = await openAll();
        const [ada, ben] = pages;
        ben.match.deal({ ...DEAL, pass: null });
        await room.advance(1_000);
        ada.connection = 'unreachable';
        ben.match.play('won');
        await room.advance(1_000);
        ben.match.playAgain();
        await room.advance(1_000);
        expect(sharesOf()).toEqual([null, null, null, null]);
        const shown: (readonly string[] | undefined)[] = [];
        ada.match.onChange(({ share }) => shown.push(share?.values));
        ben.match.deal({ ...DEAL, values: VALUES.toReversed(), pass: null });
        await room.advance(1_000);
        ada.connection = 'answers';
        await room.advance(5_000);
        expect(shown.filter((values) => values !== undefined)).toEqual([['d2', 'd1']]);
    });

    it('lets a person who watches see the match, and never lets that page open one or read a share', async () => {
        const eve = room.open('eve', RULES);
        const pages = PLAYERS.map((name) => room.open(name, RULES));
        pages.forEach((page) => page.connection = 'unreachable');
        await room.advance(60_000);
        expect(room.sentBy('eve', 'open')).toEqual([]);
        pages.forEach((page) => page.connection = 'answers');
        await room.advance(31_000);
        pages[0].match.deal({ ...DEAL, pass: null });
        await room.advance(1_000);
        expect(room.view('eve')).toMatchObject({ status: 'playing', seat: null, moves: [{ number: 1 }], share: null });
        pages[0].match.play('won');
        await room.advance(1_000);
        eve.match.playAgain();
        await room.advance(60_000);
        expect(room.sentBy('eve', 'open')).toEqual([]);
        expect(eve.shareReads).toBe(0);
    });

    it('opens no match without a player who left before the server looked', async () => {
        const pages = PLAYERS.map((name) => room.open(name, RULES));
        pages[3].isPresent = false;
        await room.advance(5_000);
        expect(room.record).toBeNull();
        pages[3].isPresent = true;
        await room.advance(31_000);
        expect(room.record).toMatchObject({ seats: { length: 4 } });
    });
});
