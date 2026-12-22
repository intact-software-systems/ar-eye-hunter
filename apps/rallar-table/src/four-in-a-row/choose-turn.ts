import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import {
    fourInARow,
    legalColumns,
    lines,
    type Position
} from './four-in-a-row.ts';

const strategy = { legalTurns: legalColumns, apply: fourInARow.apply, evaluate, mediumNodes: 450, hardNodes: 10000 };
const weights = [0, 1, 8, 50];

export function chooseTurn(position: Position, level: Difficulty, random: number): number | undefined {
    return searchTurn({ position, level, random, strategy });
}

function evaluate({ columns, result }: Position, side: Seat, depth: number): number {
    if (result) {
        if (result.winner === 'draw') {
            return 0;
        }
        return result.winner === side ? 10000 + depth : -10000 - depth;
    }
    let score = 0;
    for (const line of lines) {
        let own = 0;
        let rival = 0;
        for (const cell of line) {
            const disc = columns[cell.column][cell.row];
            if (disc === side) {
                own++;
            }
            else if (disc !== undefined) {
                rival++;
            }
        }
        if (!rival) {
            score += weights[own];
        }
        else if (!own) {
            score -= weights[rival];
        }
    }
    return score;
}
