import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { beforeEach, describe, expect, it } from 'vitest';

import { ranks, type Card } from '../../../apps/rallar-cards/src/card-deck.ts';
import { seats, type Seat } from '../../../apps/rallar-cards/src/card-seats.ts';
import {
    computeHeartsRanks,
    computeNextHeartsDeal,
    findHeartsDeal,
    replayHeartsMatch
} from '../../../apps/rallar-cards/src/hearts/replay-hearts-match.ts';
import { HeartsList } from './hearts-list.ts';

const suit = (name: '♣' | '♦' | '♠' | '♥') => ranks.map((rank): Card => `${name}${rank}`);
/** Each seat is dealt one whole suit. */
const suits = [suit('♣'), suit('♦'), suit('♠'), suit('♥')];

let list: HeartsList;

beforeEach(() => {
    list = new HeartsList(createSeededRandom(7));
});

/** Deals the next hand with these cards for each seat, and passes the last three of each where the hand passes. */
function dealSuits(hands: readonly (readonly Card[])[] = suits) {
    list.deal(undefined, hands.flat());
    if (list.match.phase === 'pass') {
        seats.forEach((seat) => list.pass(seat, hands[seat].slice(-3)));
    }
}

/** A hand of one suit for each seat, dealt so that the seat with the clubs takes all 26 points. */
function playMoon(shooter: Seat) {
    const order = seats.map((seat) => suits[(seat + 4 - shooter) % 4]);
    const { pass } = computeNextHeartsDeal(list.match);
    const offset = pass?.offset ?? 0;
    const passed = order.map((cards) => pass ? cards.slice(-3) : []);
    const dealt = order.map((cards, seat) => [...cards.filter((card) => !passed[seat].includes(card)), ...passed[seat]]);
    // What a seat passes is what the seat `offset` further holds in the end.
    list.deal(undefined, seats.map((seat) => [...dealt[seat].slice(0, 13 - passed[seat].length), ...passed[(seat + offset) % 4]]).flat());
    if (pass) {
        seats.forEach((seat) => list.pass(seat, passed[(seat + offset) % 4]));
    }
    for (let trick = 0; trick < 13; trick++) {
        seats.forEach((step) => {
            const seat = (shooter + step) % 4 as Seat;
            list.play(seat, order[seat][trick]);
        });
    }
}

describe('Hearts from the public list', () => {
    it('counts exactly the cards that the hidden hands allow', () => {
        let compared = 0;
        for (let seed = 0; seed < 12; seed++) {
            const random = createSeededRandom(seed);
            list = new HeartsList(random);
            list.deal();
            seats.forEach((seat) => list.pass(seat, list.hand(seat).slice(0, 3)));
            while (list.match.phase === 'play') {
                const legal = list.legalPlays();
                const before = list.match;
                for (const seat of seats) {
                    for (const card of list.hand(seat)) {
                        const isTaken = list.play(seat, card).status === 'appended';
                        const counts = isTaken && list.match.playedCards.length > before.playedCards.length;
                        expect(counts, `${seed}: ${seat} ${card}`).toBe(legal.some((play) => play.seat === seat && play.card === card));
                        compared += 1;
                        if (isTaken) {
                            list.withdraw();
                        }
                    }
                }
                const { seat, card } = legal[Math.floor(random() * legal.length)];
                list.play(seat, card);
            }
            expect(list.match.table.penalties.reduce((sum, points) => sum + points, 0) % 26).toBe(0);
        }
        expect(compared).toBeGreaterThan(10_000);
    });

    it('plays hand after hand to one lowest score, and ranks every seat by its points', () => {
        while (list.match.phase !== 'over') {
            expect(computeHeartsRanks(list.moves)).toBeNull();
            list.playHand();
        }
        const { scores, winner, handNumber } = list.match;
        expect(handNumber).toBeGreaterThan(3);
        expect(Math.max(...scores)).toBeGreaterThanOrEqual(100);
        expect(scores[winner!]).toBe(Math.min(...scores));
        expect(computeHeartsRanks(list.moves)).toEqual(scores.map((points) => 1 + scores.filter((other) => other < points).length));
        const { moves } = list;
        list.deal(computeNextHeartsDeal(list.match));
        expect(list.match).toEqual(replayHeartsMatch(moves));
    });

    it('passes left, right, across and not at all, counts a moon for the others, and ends with shared places', () => {
        const directions = ['left', 'right', 'across', 'hold'];
        for (const [index, direction] of directions.entries()) {
            expect(list.match.phase).toBe('deal');
            playMoon(0);
            expect(list.match.table).toMatchObject({ direction, tricksPlayed: 13, penalties: [0, 26, 26, 26] });
            expect(list.match.scores).toEqual([0, 26, 26, 26].map((points) => points * (index + 1)));
        }
        expect(computeHeartsRanks(list.moves)).toEqual([1, 2, 2, 2]);
        expect(list.match).toMatchObject({ phase: 'over', winner: 0, deal: null });
    });

    it('plays on past 100 points while two seats share the lowest score', () => {
        ([0, 1, 0, 1] as const).forEach(playMoon);
        expect(list.match.scores).toEqual([52, 52, 104, 104]);
        expect(list.match.phase).toBe('deal');
        expect(computeHeartsRanks(list.moves)).toBeNull();
        playMoon(1);
        expect(list.match.scores).toEqual([78, 52, 130, 130]);
        expect(computeHeartsRanks(list.moves)).toEqual([2, 1, 3, 3]);
    });

    it('takes only the whole deck with the passing of that hand, and only when a hand is due', () => {
        const due = computeNextHeartsDeal(list.match);
        list.deal({ ...due, values: due.values.slice(4), handSize: 12 }, due.values.slice(4));
        list.deal({ ...due, values: due.values.map((card) => card.toLowerCase()) }, due.values);
        list.deal({ ...due, pass: null }, due.values);
        list.deal({ ...due, pass: { count: 3, offset: 3 } }, due.values);
        list.deal({ ...due, pass: { count: 2, offset: 1 } }, due.values);
        list.deal({ ...due, handSize: 12 }, due.values);
        expect(list.moves).toHaveLength(6);
        expect(list.match).toMatchObject({ phase: 'deal', handNumber: 0 });
        expect(findHeartsDeal(list.moves)).toBeNull();
        list.deal({ ...due, values: due.values.toReversed() });
        expect(list.match).toMatchObject({ phase: 'pass', handNumber: 1, deal: 7 });
        expect(findHeartsDeal(list.moves)).toBe(7);
    });

    it('keeps the first deal of a hand, so nobody who saw a bad hand can deal another', () => {
        list.deal();
        const before = list.match;
        list.deal(computeNextHeartsDeal({ ...before, handNumber: 0 }), suits.flat());
        expect(seats.map((seat) => list.pass(seat, suits[seat].slice(0, 3), 2).status)).toEqual(Array(4).fill('appended'));
        expect(list.match).toEqual(before);
        expect(before).toMatchObject({ phase: 'pass', deal: 1 });
    });

    it('opens with the two of clubs of whoever shows it, and skips what does not count', () => {
        dealSuits();
        expect(list.match).toMatchObject({ phase: 'play', passedSeats: [0, 1, 2, 3], table: { turn: undefined } });
        const before = list.match;
        const skip = (seat: Seat, card: Card, lacks: readonly Card[] = []) => {
            expect(list.play(seat, card, lacks).status).toBe('appended');
            expect(list.match).toEqual(before);
        };
        skip(0, '♣3');
        skip(1, '♦2', ['♣2']);
        const opener: Seat = 0;
        list.play(opener, '♣2');
        expect(list.match.table).toMatchObject({ turn: 1, trick: [{ seat: 0, card: '♣2' }] });
        const opened = list.match;
        // Seat one got the last three clubs in the passing, so it may not say that it has none.
        expect(list.play(1, '♦2')).toEqual({ status: 'refused', code: 'values-held' });
        list.play(1, '♦2', []);
        list.play(2, '♠2', ['♣3']);
        expect(list.match).toEqual(opened);
        list.play(1, '♣Q');
        expect(list.match.table.turn).toBe(2);
    });

    it('skips a card that was played before, a proof for another deal and values that are no card', () => {
        dealSuits();
        list.play(0, '♣2');
        const before = list.match;
        const [last] = list.moves.slice(-1);
        const add = (change: Partial<RoomMoveList.Move>) => replayHeartsMatch([...list.moves, { ...last, number: last.number + 1, seat: 2, ...change }]);
        const proof = { deal: before.deal!, holds: ['♣K'], lacks: [] };
        expect(add({ value: { card: '♣K' }, proof })).not.toEqual(before);
        const skipped: readonly Partial<RoomMoveList.Move>[] = [
            { value: { card: '♣2' }, proof: { ...proof, holds: ['♣2'] } },
            { value: { card: '♣K' }, proof: { ...proof, deal: 99 } },
            { value: { card: '♣K' }, proof: { ...proof, holds: ['♣3'] } },
            { value: { card: '♣K' }, proof: undefined },
            { value: { card: '♣1' }, proof: { ...proof, holds: ['♣1'] } },
            { value: { card: '♣K', more: 1 }, proof },
            { value: '♣K', proof }
        ];
        skipped.forEach((change) => expect(add(change)).toEqual(before));
    });
});
