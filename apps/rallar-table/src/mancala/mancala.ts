import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { mancalaGame } from '../games.ts';
import type { TableRules, TurnState } from '../table-match.ts';

export interface Position extends TurnState {
    readonly board: readonly number[];
}

export const colours = ['Teal', 'Amber'] as const;
export const rows = [[0, 1, 2, 3, 4, 5], [7, 8, 9, 10, 11, 12]] as const;
export const stores = [6, 13] as const;
export const pits: readonly number[] = rows.flat();

export const mancala: TableRules<Position, number> = {
    ...mancalaGame,
    initial() {
        return { side: 0, board: [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0] };
    },
    apply(position, pit) {
        if (!legalTurns(position).includes(pit)) {
            return Either.ofLeft('Choose a nonempty pit on your side.');
        }
        const { side } = position;
        const opponent = side === 0 ? 1 : 0;
        const store = stores[side];
        const board = [...position.board];
        let seeds = board[pit];
        board[pit] = 0;
        let last = pit;
        while (seeds > 0) {
            last = (last + 1) % board.length;
            if (last !== stores[opponent]) {
                board[last]++;
                seeds--;
            }
        }

        const opposite = 12 - last;
        if (rows[side].some((index) => index === last) && board[last] === 1 && board[opposite] > 0) {
            board[store] += 1 + board[opposite];
            board[last] = 0;
            board[opposite] = 0;
        }
        if (rows.some((row) => row.every((index) => board[index] === 0))) {
            return Either.ofRight(sweep({ ...position, board }));
        }
        return Either.ofRight({ board, side: last === store ? side : opponent });
    },
    describe(pit) {
        return 'Pit ' + pitNumber(pit);
    }
};

export function pitNumber(pit: number): number {
    return pits.indexOf(pit) + 1;
}

export function toScore(board: readonly number[]): string {
    return colours.map((colour, seat) => colour + ' ' + board[stores[seat]]).join(' · ');
}

export function legalTurns({ result, side, board }: Position): readonly number[] {
    return result ? [] : rows[side].filter((index) => board[index] > 0);
}

function sweep(position: Position): Position {
    const board = [...position.board];
    for (const [seat, row] of rows.entries()) {
        for (const pit of row) {
            board[stores[seat]] += board[pit];
            board[pit] = 0;
        }
    }
    const [teal, amber] = stores.map((store) => board[store]);
    return {
        board,
        side: position.side,
        result: { winner: teal === amber ? 'draw' : teal > amber ? 0 : 1, reason: toScore(board) }
    };
}
