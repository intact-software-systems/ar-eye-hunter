import type { Outcome } from '../table-match.ts';
import { hasExitFort } from './has-exit-fort.ts';
import type { Position } from './hnefatafl.ts';
import {
    corners,
    directions,
    legalTurns,
    owns,
    positionKey,
    step,
    throne
} from './movement.ts';

export function computeOutcome(position: Position, destination: number): Outcome | undefined {
    const { board, side, prior } = position;
    const king = board.indexOf('king');
    if (corners.includes(king)) {
        return { winner: 1, reason: 'King escaped' };
    }
    const neighbours = directions.map((direction) => step(king, direction));
    const edge = neighbours.includes(-1);
    if (
        !edge && side === 1 && neighbours.includes(destination) &&
        neighbours.every((square) => board[square] === 'attacker' || square === throne)
    ) {
        return { winner: 0, reason: 'King captured' };
    }
    if (edge && hasExitFort(board, king)) {
        return { winner: 1, reason: 'Exit fort' };
    }
    if (!edge && encircled(board)) {
        return { winner: 0, reason: 'Defenders encircled' };
    }
    if (!legalTurns(position).length) {
        return { winner: side === 0 ? 1 : 0, reason: 'No legal moves' };
    }
    if (board.filter(Boolean).length === 2 && board.includes('attacker')) {
        return { winner: 'draw', reason: 'Insufficient forces' };
    }
    const key = positionKey(position);
    if (prior.filter((previous) => previous === key).length >= 2) {
        return { winner: 0, reason: 'Repeated position' };
    }
}

function encircled(board: Position['board']): boolean {
    const region = new Set<number>();
    for (const [square, piece] of board.entries()) {
        if (owns(piece, 1)) {
            region.add(square);
        }
    }
    for (const square of region) {
        for (const direction of directions) {
            const next = step(square, direction);
            if (next === -1) {
                return false;
            }
            if (board[next] !== 'attacker') {
                region.add(next);
            }
        }
    }
    return true;
}
