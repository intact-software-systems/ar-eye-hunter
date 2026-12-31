import { describe, expect, it } from 'vitest';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { computeDeckOrder, type Card } from '../../../apps/rallar-cards/src/card-deck.ts';
import {
    dealHearts,
    passCards,
    playCard,
    toPrivateHand,
    type HeartsHand
} from '../../../apps/rallar-cards/src/hearts/hearts-hand.ts';
import { computePlayError } from '../../../apps/rallar-cards/src/hearts/hearts-rules.ts';
import { computeScores } from '../../../apps/rallar-cards/src/hearts/hearts-scores.ts';

const clubs = ['♣2', '♣3', '♣4', '♣5', '♣6', '♣7', '♣8', '♣9', '♣10', '♣J', '♣Q', '♣K', '♣A'] as const;
const diamonds = ['♦2', '♦3', '♦4', '♦5', '♦6', '♦7', '♦8', '♦9', '♦10', '♦J', '♦Q', '♦K', '♦A'] as const;
const spades = ['♠2', '♠3', '♠4', '♠5', '♠6', '♠7', '♠8', '♠9', '♠10', '♠J', '♠Q', '♠K', '♠A'] as const;
const hearts = ['♥2', '♥3', '♥4', '♥5', '♥6', '♥7', '♥8', '♥9', '♥10', '♥J', '♥Q', '♥K', '♥A'] as const;
const order = clubs.flatMap((card, index) => [card, diamonds[index], spades[index], hearts[index]]);

describe('four-seat Hearts', () => {
    it('deals a fixed order clockwise once and rejects missing or duplicate cards', () => {
        const hand = dealHearts(order, 4).right!;
        expect(hand.hands).toEqual([clubs, diamonds, spades, hearts]);
        expect(hand.table.turn).toBe(0);
        expect(dealHearts(order.slice(1), 4).left).toBeDefined();
        expect(dealHearts([...order.slice(1), '♣3'], 4).left).toBeDefined();
        const shuffled = computeDeckOrder(createSeededRandom(42));
        expect(shuffled).toEqual(computeDeckOrder(createSeededRandom(42)));
        expect(shuffled).not.toEqual(computeDeckOrder(createSeededRandom(43)));
        expect(new Set(dealHearts(shuffled, 4).right!.hands.flat())).toEqual(new Set(order));
    });

    it.each([[1, 1], [2, 3], [3, 2], [5, 1]] as const)('hand %i passes three atomically to seat %i from seat zero', (number, recipient) => {
        const hand = dealHearts(order, number).right!;
        for (const invalid of [['♣2', '♣3'], ['♣2', '♣3', '♣3'], ['♣2', '♣3', '♦2']] as const) {
            expect(passCards(hand, 0, invalid).left).toBeDefined();
        }
        const first = passCards(hand, 0, clubs.slice(0, 3)).right!;
        expect(passCards(first, 0, clubs.slice(3, 6)).left).toBeDefined();
        expect(playCard(first, 0, '♣2').left).toBeDefined();
        expect(toPrivateHand(first, 1)).toEqual({ cards: diamonds, pass: [] });
        expect(toPrivateHand(first, 0)).toEqual({ cards: clubs, pass: clubs.slice(0, 3) });
        expect(JSON.stringify(first.table)).not.toMatch(/[♣♦♠♥]/);
        const second = passCards(first, 1, diamonds.slice(0, 3)).right!;
        const third = passCards(second, 2, spades.slice(0, 3)).right!;
        const exchanged = passCards(third, 3, hearts.slice(0, 3)).right!;
        expect(third.hands).toEqual(hand.hands);
        expect(exchanged.table.turn).toBe(recipient);
        expect(exchanged.hands[recipient]).toEqual(expect.arrayContaining(['♣2', '♣3', '♣4']));
        expect(exchanged.hands.map((cards) => cards.length)).toEqual([13, 13, 13, 13]);
        expect(new Set(exchanged.hands.flat())).toEqual(new Set(order));
        expect(passCards(exchanged, 3, hearts.slice(3, 6)).left).toBeDefined();
    });

    it('opens only with the two of clubs, permits a forced penalty, then awards the next lead to the winner', () => {
        const hand = dealHearts(order, 4).right!;
        expect(playCard(hand, 0, '♣3').left).toBeDefined();
        const lead = playCard(hand, 0, '♣2').right!;
        expect(playCard(lead, 0, '♣2').left).toBeDefined();
        expect(playCard(lead, 1, '♠2').left).toBeDefined();
        const discard = playCard(lead, 1, '♦A').right!;
        expect(playCard(discard, 2, '♠Q').left).toBeDefined();
        const third = playCard(discard, 2, '♠A').right!;
        const won = playCard(third, 3, '♥A').right!;
        expect(won.table).toMatchObject({ turn: 0, trick: [], heartsBroken: true, penalties: [1, 0, 0, 0] });
        expect(won.table.lastTrick.map((play) => play.card)).toEqual(['♣2', '♦A', '♠A', '♥A']);
        expect(playCard(won, 0, '♣2').left).toBeDefined();
    });

    it('requires following suit and allows a heart lead only after breaking or when forced', () => {
        const trick = [{ seat: 0, card: '♦7' }] as const;
        const turn = { trick, heartsBroken: false, tricksPlayed: 1 };
        expect(computePlayError(turn, ['♦10', '♠Q'], '♠Q')).toMatch(/diamonds/i);
        expect(computePlayError(turn, ['♥2', '♠Q'], '♠Q')).toBeUndefined();
        const lead = { ...turn, trick: [] };
        expect(computePlayError(lead, ['♥2', '♠Q'], '♥2')).toMatch(/hearts/i);
        expect(computePlayError(lead, ['♥2'], '♥2')).toBeUndefined();
        expect(computePlayError({ ...lead, heartsBroken: true }, ['♥2', '♠Q'], '♥2')).toBeUndefined();
    });

    it('gives all 26 penalties to the only player who can follow the lead over thirteen tricks', () => {
        let hand = dealHearts(order, 4).right!;
        for (const [index, card] of clubs.entries()) {
            hand = playTrick(hand, [card, diamonds[index], spades[index], hearts[index]]);
        }
        expect(hand.table).toMatchObject({ tricksPlayed: 13, penalties: [26, 0, 0, 0], turn: undefined });
        expect(hand.hands.flat()).toEqual([]);
        expect(playCard(hand, 0, '♣2').left).toBeDefined();
    });

    it('counts aces high and leaves hearts unbroken after the queen of spades', () => {
        const opening = ['♣2', '♣9', '♣A', '♣K', '♦2', '♣3', '♠Q', '♣5'] as const;
        const mixed = [...opening, ...order.filter((card) => !opening.some((first) => first === card))];
        const hand = dealHearts(mixed, 4).right!;
        const won = playTrick(hand, ['♣2', '♣9', '♣A', '♣K']);
        expect(won.table.turn).toBe(2);
        const queen = playCard(won, 2, '♠Q').right!;
        expect(queen.table.heartsBroken).toBe(false);
    });

    it('scores a moon and continues a tied low score beyond the threshold until a unique winner emerges', () => {
        const moon = computeScores([26, 0, 0, 0], [0, 0, 0, 0]);
        expect(moon.hand).toEqual([0, 26, 26, 26]);
        expect(moon.winner).toBeUndefined();
        const tied = computeScores([13, 3, 5, 5], [87, 17, 15, 50]);
        expect(tied.total).toEqual([100, 20, 20, 55]);
        expect(tied.winner).toBeUndefined();
        expect(computeScores([0, 6, 7, 13], tied.total).winner).toBe(1);
    });
});

function playTrick(hand: HeartsHand, cards: readonly Card[]): HeartsHand {
    let current = hand;
    for (const card of cards) {
        current = playCard(current, current.table.turn!, card).right!;
    }
    return current;
}
