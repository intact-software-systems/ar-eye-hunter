import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { Difficulty } from '../computer-match.tsx';
import { searchTurn, type SearchLimits } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import {
    legalTurns,
    lines,
    playLegalTurn,
    type Action,
    type Position
} from './morris.ts';

const strategy = {
    legalTurns,
    apply: (position: Position, action: Action) => Either.ofRight<string, Position>(playLegalTurn(position, action)),
    evaluate,
    computeLimits
};

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    return searchTurn({ position, level, random, strategy });
}

function computeLimits(level: 'Medium' | 'Hard' | 'Expert', turnCount: number): SearchLimits {
    switch (level) {
        case 'Medium':
            return { maximumDepth: 1, nodes: turnCount };
        case 'Hard':
            // Flying can give both players over fifty choices per turn.
            return { maximumDepth: turnCount > 24 ? 2 : 3, nodes: Infinity };
        case 'Expert':
            return { maximumDepth: 10, nodes: 4000 };
    }
}

function evaluate({ board, reserves, result }: Position, side: Seat, depth: number): number {
    if (result) {
        if (result.winner === 'draw') {
            return 0;
        }
        return result.winner === side ? 10000 + depth : -10000 - depth;
    }
    let advantage = reserves[0] - reserves[1];
    for (const piece of board) {
        if (piece !== null) {
            advantage += piece === 0 ? 1 : -1;
        }
    }
    let score = advantage * 100;
    for (const line of lines) {
        let ivory = 0;
        let onyx = 0;
        for (const point of line) {
            ivory += Number(board[point] === 0);
            onyx += Number(board[point] === 1);
        }
        if (onyx === 0) {
            score += ivory === 2 ? 12 : ivory;
        }
        if (ivory === 0) {
            score -= onyx === 2 ? 12 : onyx;
        }
    }
    return side === 0 ? score : -score;
}
