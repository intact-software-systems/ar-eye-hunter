import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { computeTriviaRanks, replayTrivia } from '../../../apps/rallar-party/src/trivia/replay-trivia.ts';

export const openedAtEpochMs = 1_000_000;

/** A room's move list as the server keeps it: it numbers and stamps every move and judges none. */
export class TriviaList {
    readonly list: Pick<RoomMoveList, 'listId' | 'openedAtEpochMs' | 'seats'>;
    moves: readonly RoomMoveList.Move[] = [];

    constructor(players: number) {
        const seats = Array.from({ length: players }, (_, index) => ({ seat: index + 1, principalId: `guest-${index + 1}` }));
        this.list = { listId: 'quiz-1', openedAtEpochMs, seats };
    }

    /** `atMs` counts from the opening of the list. */
    add(seat: number, atMs: number, value: ApiJsonValue): void {
        this.moves = [...this.moves, { number: this.moves.length + 1, seat, acceptedAtEpochMs: openedAtEpochMs + atMs, value }];
    }

    /** One letter for each seat in order. A dot stands for no answer. */
    answer(question: number, atMs: number, letters: string): void {
        [...letters].forEach((letter, index) => {
            if (letter !== '.') {
                this.add(index + 1, atMs, { kind: 'answer', question, letter });
            }
        });
    }

    next(seat: number, atMs: number, question: number): void {
        this.add(seat, atMs, { kind: 'next', question });
    }

    replay() {
        return replayTrivia(this.moves, this.list);
    }

    ranks() {
        return computeTriviaRanks(this.moves, this.list);
    }
}
