import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import {
    blackHole,
    computeSums,
    type Position
} from './black-hole.ts';

const strategy = {
    legalTurns: ({ board }: Position) => board.flatMap((value, index) => value === 0 ? [index] : []),
    apply: blackHole.rules(2).apply,
    evaluate,
    mediumNodes: 500,
    hardNodes: 8000
};

export function chooseTurn(position: Position, level: Difficulty, random: number): number | undefined {
    if (!position.result) {
        return searchTurn({ position, level, random, strategy });
    }
}

function evaluate({ board, result }: Position, side: Seat) {
    if (result) {
        if (result.winner === 'draw') {
            return 0;
        }
        return result.winner === side ? 10000 : -10000;
    }
    // Every empty cell is still a potential hole. Minimise exposure across all of them.
    let advantage = 0;
    for (const cell of board.keys()) {
        if (board[cell] === 0) {
            const [red, blue] = computeSums(board, cell);
            advantage += blue - red;
        }
    }
    return side === 0 ? advantage : -advantage;
}
