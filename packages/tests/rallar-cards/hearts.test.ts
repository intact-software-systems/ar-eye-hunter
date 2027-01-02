import { describe, expect, it } from 'vitest';

import { type Card } from '../../../apps/rallar-cards/src/card-deck.ts';
import { computePlayError } from '../../../apps/rallar-cards/src/hearts/hearts-rules.ts';
import { computeScores } from '../../../apps/rallar-cards/src/hearts/hearts-scores.ts';
import { computeTable, createHeartsTable, type HeartsTable } from '../../../apps/rallar-cards/src/hearts/hearts-table.ts';

describe('the rules of Hearts', () => {
    it('opens only with the two of clubs and permits a penalty in the first trick only to a hand of penalties', () => {
        const table = createHeartsTable(4);
        expect(computePlayError(table, ['♣2', '♣3'], '♣3')).toMatch(/2 of clubs/);
        expect(computePlayError(table, ['♣2', '♣3'], '♣2')).toBeUndefined();
        expect(computePlayError(table, ['♣3'], '♣2')).toMatch(/in your hand/);
        const opened = playCards(table, ['♣2', '♦A']);
        expect(computePlayError(opened, ['♠Q', '♠A'], '♠Q')).toMatch(/penalty/);
        expect(computePlayError(opened, ['♥A', '♠Q'], '♥A')).toBeUndefined();
    });

    it('gives the trick to the highest card of the suit that led, and its winner leads next', () => {
        const won = playCards(createHeartsTable(4), ['♣2', '♦A', '♠A', '♥A']);
        expect(won).toMatchObject({ turn: 0, trick: [], tricksPlayed: 1, heartsBroken: true, penalties: [1, 0, 0, 0] });
        expect(won.lastTrick.map(({ card }) => card)).toEqual(['♣2', '♦A', '♠A', '♥A']);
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

    it('counts aces high, and the queen of spades costs 13 without breaking hearts', () => {
        const won = playCards(createHeartsTable(4), ['♣2', '♣9', '♣A', '♣K']);
        expect(won.turn).toBe(2);
        const queen = playCards(won, ['♠Q', '♠2', '♠3', '♠10']);
        expect(queen).toMatchObject({ turn: 2, heartsBroken: false, penalties: [0, 0, 13, 0] });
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

/** Plays the cards from the seat that has the turn, or from South, who opens. */
function playCards(table: HeartsTable, cards: readonly Card[]): HeartsTable {
    return cards.reduce((current, card) => computeTable(current, { seat: current.turn ?? 0, card }), table);
}
