import {
    describe,
    expect,
    it
} from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { Referee } from '../server/referee.ts';
import type { PartyGame } from '../src/party/party-game.ts';

interface Deal {
    readonly side: number;
    readonly cards: readonly string[];
}

interface Hand {
    readonly side: number;
    readonly card: string;
}

const game: PartyGame<Deal, number, Hand> = {
    id: 'deal',
    version: 1,
    counts: [3],
    colours: () => ['A', 'B', 'C'],
    rules: () => ({
        id: 'deal',
        version: 1,
        initial: () => ({ side: 0, cards: ['ace', 'king', 'queen'] }),
        apply: (position: Deal, action: number) =>
            action === 1
                ? Either.ofRight({ ...position, side: (position.side + 1) % 3 })
                : Either.ofLeft('illegal'),
        describe: () => 'Played'
    }),
    view: (position: Deal, seat: number) => ({ side: position.side, card: position.cards[seat] }),
    isAction: (value): value is number => typeof value === 'number'
};

describe('Rallar seat authority', () => {
    it('reserves owner, fixes full roster and projects only the caller’s private state on recovery', () => {
        const room = new Referee(game, 3, 'a');
        expect(room.join('b')).toBe(true);
        expect(room.read('b').match).toBeUndefined();
        room.join('a');
        room.join('c');
        expect(room.join('d')).toBe(false);
        expect(room.join('b')).toBe(true);

        const first = room.read('b');
        expect(first).toEqual({
            seat: 1,
            ready: 3,
            votes: 0,
            voted: false,
            match: {
                id: expect.any(String),
                revision: 0,
                history: [],
                position: { side: 0, card: 'king' }
            }
        });

        if (!first.match) {
            throw new Error('Missing match after all seats filled');
        }
        const command = { kind: 'turn', id: first.match.id, revision: 0, action: 1 };
        for (const actor of ['d', 'b', 'a', 'a']) {
            room.accept(actor, command);
        }
        expect(room.read('a').match?.revision).toBe(1);
        room.accept('b', { ...command, revision: 1, action: 0 });
        expect(room.read('b').match?.history).toEqual(['Played']);
        room.accept('c', { ...command, revision: 1, kind: 'resign' });
        expect(room.read('b').match?.result?.winner).toBe('draw');

        const vote = { ...command, revision: 2, kind: 'rematch' };
        for (const actor of ['a', 'b', 'b']) {
            room.accept(actor, vote);
        }
        expect(room.read('b').match?.id).toBe(command.id);
        room.accept('c', vote);
        expect(room.read('b').match?.id).not.toBe(command.id);
        expect(room.read('b').seat).toBe(2);
        room.accept('c', command);
        expect(room.read('c').match?.history).toHaveLength(0);
    });
});
