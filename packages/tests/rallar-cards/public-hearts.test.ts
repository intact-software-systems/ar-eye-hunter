import { describe, expect, it } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { seats } from '../../../apps/rallar-cards/src/card-seats.ts';
import { decodePublicHearts, toPublicHearts } from '../../../apps/rallar-cards/src/hearts/public-hearts.ts';
import { HeartsList } from './hearts-list.ts';

const shown = {
    phase: 'play',
    handNumber: 2,
    turn: 1,
    trick: [{ seat: 3, card: '♠4' }, { seat: 0, card: '♠Q' }],
    lastTrick: [{ seat: 2, card: '♣2' }, { seat: 3, card: '♣9' }, { seat: 0, card: '♣A' }, { seat: 1, card: '♦3' }],
    penalties: [0, 1, 0, 2],
    scores: [3, 13, 10, 0],
    winner: null
} as const;

/** A match with everything that a page could ever know of it, also what the rules never put there. */
const secrets = {
    ...shown,
    deal: 57,
    passedSeats: [2, 3],
    playedCards: ['♣2', '♣9', '♣A', '♦3', '♠4', '♠Q'],
    hands: [['♥K'], ['♥5'], ['♠A'], ['♦10']],
    share: { values: ['♥K'], passed: ['♥J', '♥Q', '♥A'] },
    sessionId: 'guest-session-1',
    table: {
        turn: shown.turn,
        trick: shown.trick.map((play) => ({ ...play, proof: { holds: [play.card], lacks: ['♥7'] }, name: 'Anna' })),
        lastTrick: shown.lastTrick.map((play) => ({ ...play, principalId: 'guest-1' })),
        penalties: shown.penalties,
        direction: 'right',
        tricksPlayed: 1,
        heartsBroken: false
    }
} as const;

describe('what people outside the room see of a match of Hearts', () => {
    it('is the table and the score, and nothing else that a page knows', () => {
        expect(toPublicHearts(secrets)).toEqual(shown);
    });

    it('is the same before and after players passed, and holds no card before the first play', () => {
        const list = new HeartsList(createSeededRandom(5));
        list.deal();
        const before = toPublicHearts(list.match);
        expect(before).toEqual({
            phase: 'pass',
            handNumber: 1,
            turn: null,
            trick: [],
            lastTrick: [],
            penalties: [0, 0, 0, 0],
            scores: [0, 0, 0, 0],
            winner: null
        });
        seats.slice(0, 3).forEach((seat) => {
            list.pass(seat, list.hand(seat).slice(0, 3));
            expect(toPublicHearts(list.match)).toEqual(before);
        });
        list.pass(3, list.hand(3).slice(0, 3));
        expect(toPublicHearts(list.match), 'does not say who holds the 2 of clubs').toEqual({ ...before, phase: 'play' });
    });

    it('arrives as it was sent, at every moment of a whole match', () => {
        const list = new HeartsList(createSeededRandom(3));
        const sent = [toPublicHearts(list.match)];
        while (list.match.phase !== 'over') {
            list.playHand();
            sent.push(toPublicHearts(list.match));
        }
        expect(sent.at(-1)!.winner).not.toBeNull();
        sent.forEach((view) => expect(decodePublicHearts(JSON.parse(JSON.stringify(view)))).toEqual(view));
        expect(decodePublicHearts(shown)).toEqual(shown);
    });
});

describe('the page of somebody who watches', () => {
    it.each<readonly [string, ApiJsonObject]>([
        ['another field', { hands: [] }],
        ['an unknown phase', { phase: 'bid' }],
        ['a hand number that is none', { handNumber: -1 }],
        ['a turn of nobody', { turn: 4 }],
        ['a winner of nobody', { winner: 'South' }],
        ['a card that is none', { trick: [{ seat: 0, card: '♠1' }] }],
        ['a play with another field', { trick: [{ seat: 0, card: '♠4', name: 'Anna' }] }],
        ['a seat that plays twice', { trick: [{ seat: 0, card: '♠4' }, { seat: 0, card: '♠5' }] }],
        ['a trick that is no list', { lastTrick: 'none' }],
        ['points for three seats', { scores: [0, 0, 0] }],
        ['points that are no number', { penalties: [0, 0, 0, '<b>'] }]
    ])('refuses %s', (_, change) => {
        expect(() => decodePublicHearts({ ...shown, ...change })).toThrow();
    });

    it('refuses a view in which a field is missing', () => {
        for (const field of Object.keys(shown)) {
            expect(() => decodePublicHearts(Object.fromEntries(Object.entries(shown).filter(([key]) => key !== field)))).toThrow();
        }
    });
});
