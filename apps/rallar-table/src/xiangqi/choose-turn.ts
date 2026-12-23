import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import { crossedRiver } from './threats.ts';
import {
    toGame,
    xiangqi,
    type Position
} from './xiangqi.ts';

const material = { k: 0, a: 200, b: 200, n: 410, r: 900, c: 450, p: 100 };
const strategy = {
    legalTurns: orderedMoves,
    apply: xiangqi.apply,
    evaluate,
    mediumNodes: 240,
    hardNodes: 1050
};

export function chooseTurn(position: Position, level: Difficulty, random: number): string | undefined {
    return searchTurn({ position, level, random, strategy });
}

function orderedMoves(position: Position): readonly string[] {
    if (position.result) {
        return [];
    }
    const moves = toGame(position).moves({ verbose: true });
    return moves.map((move) => {
        const capture = move.captured ? 10 * material[move.captured] - material[move.piece] : 0;
        return { action: move.lan, priority: capture + (move.isCheck ? 500 : 0) };
    }).sort((left, right) => right.priority - left.priority).map((move) => move.action);
}

function evaluate(position: Position, seat: Seat, depth: number): number {
    if (position.result) {
        if (position.result.winner === 'draw') {
            return 0;
        }
        return (position.result.winner === seat ? 1 : -1) * (100000 + depth);
    }
    let score = 0;
    for (const piece of toGame(position).board().flat()) {
        if (!piece) {
            continue;
        }
        const { type, color, square } = piece;
        const centre = 4 - Math.abs(square.charCodeAt(0) - 'e'.charCodeAt(0));
        const advance = color === 'w' ? Number(square[1]) : 9 - Number(square[1]);
        const development = type === 'k' ? -advance : advance + centre;
        const soldier = type === 'p' && crossedRiver(color, square) ? 100 : 0;
        score += (color === 'w' ? 1 : -1) * (material[type] + development + soldier);
    }
    return seat === 0 ? score : -score;
}
