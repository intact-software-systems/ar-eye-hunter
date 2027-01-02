import { describe, expect, it } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { decodePublicCheckers, toPublicCheckers } from '../../src/checkers/public-checkers.ts';
import { replayCheckersCourt } from '../../src/checkers/replay-checkers-court.ts';

const shown = { board: { c3: 'red', e5: 'redKing', f6: 'ivory', h8: 'ivoryKing' }, turn: 1, winner: null } as const;

/** A match with everything that a page could ever know of it, also what the rules never put there. */
const secrets = {
    id: 'match-of-the-room-1',
    revision: 12,
    history: ['c3–d4', 'b6–a5'],
    names: ['Anna', 'Bea'],
    position: {
        board: { ...shown.board, d4: undefined, b6: undefined },
        side: shown.turn,
        quiet: 3,
        occurrences: { '1:c3:red': 2 },
        sessionId: 'guest-session-1'
    }
} as const;

describe('what people outside the room see of a match of Checkers', () => {
    it('is the board and whose turn it is, and nothing else that a page knows', () => {
        expect(Object.keys(toPublicCheckers(secrets).board)).toEqual(['c3', 'e5', 'f6', 'h8']);
        expect(toPublicCheckers(secrets)).toEqual(shown);
    });

    it('is the result once there is one, without the words that an app could add to it', () => {
        const result = { winner: 0, reason: 'Anna gave up' } as const;
        expect(toPublicCheckers({ ...secrets, result })).toEqual({ ...shown, winner: 0 });
    });

    it('arrives as it was sent', () => {
        const moves: readonly RoomMoveList.Move[] = [
            { number: 1, seat: 1, acceptedAtEpochMs: 1, value: { path: ['c3', 'd4'] } },
            { number: 2, seat: 2, acceptedAtEpochMs: 2, value: { resign: true } }
        ];
        for (const count of [0, 1, 2]) {
            const view = toPublicCheckers(replayCheckersCourt(moves.slice(0, count)));
            expect(decodePublicCheckers(JSON.parse(JSON.stringify(view)))).toEqual(view);
        }
        expect(decodePublicCheckers({ ...shown, winner: 'draw' })).toEqual({ ...shown, winner: 'draw' });
    });
});

describe('the page of somebody who watches', () => {
    it.each<readonly [string, ApiJsonObject]>([
        ['another field', { history: [] }],
        ['a board that is none', { board: ['red'] }],
        ['a square that is none', { board: { i9: 'red' } }],
        ['a square on which no piece stands', { board: { a2: 'red' } }],
        ['a piece that is none', { board: { c3: 'queen' } }],
        ['a turn of nobody', { turn: null }],
        ['a winner of nobody', { winner: 'Anna' }]
    ])('refuses %s', (_, change) => {
        expect(() => decodePublicCheckers({ ...shown, ...change })).toThrow();
    });

    it('refuses a view in which a field is missing', () => {
        for (const field of Object.keys(shown)) {
            expect(() => decodePublicCheckers(Object.fromEntries(Object.entries(shown).filter(([key]) => key !== field)))).toThrow();
        }
    });
});
