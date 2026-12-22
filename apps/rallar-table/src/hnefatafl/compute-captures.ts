import type { Seat } from '../table-match.ts';
import type { Position } from './hnefatafl.ts';
import {
    corners,
    directions,
    owns,
    step,
    throne
} from './movement.ts';

export function computeCaptures(board: Position['board'], to: number, side: Seat): Set<number> {
    const captured = new Set<number>();
    for (const direction of directions) {
        const target = step(to, direction);
        if (target === -1 || !owns(board[target], side === 0 ? 1 : 0) || board[target] === 'king') {
            continue;
        }
        const beyond = step(target, direction);
        if (beyond === -1) {
            continue;
        }
        if (owns(board[beyond], side) || corners.includes(beyond) || (beyond === throne && !board[beyond])) {
            captured.add(target);
        }
    }
    for (const outward of directions) {
        const edge = step(to, outward);
        if (edge !== -1 && step(edge, outward) !== -1) {
            continue;
        }
        for (const square of shieldwall(board, side, { to, outward })) {
            captured.add(square);
        }
    }
    return captured;
}

interface EdgeMove {
    readonly to: number;
    readonly outward: number;
}

function shieldwall(board: Position['board'], side: Seat, { to, outward }: EdgeMove): number[] {
    const across = Math.abs(outward) === 1 ? 11 : 1;
    const start = outward === -1 || outward === -11 ? 0 : outward === 1 ? 10 : 110;
    const result: number[] = [];
    let run: number[] = [];
    let bracket = false;
    for (let i = 0; i <= 10; i++) {
        const square = start + i * across;
        const flank = owns(board[square], side) || corners.includes(square);
        if (flank) {
            const closes = square === to || run[0] - across === to || run.includes(to + outward);
            if (bracket && run.length >= 2 && closes) {
                result.push(...run.filter((point) => board[point] !== 'king'));
            }
            run = [];
            bracket = true;
        }
        else if (board[square] && owns(board[square - outward], side)) {
            run.push(square);
        }
        else {
            run = [];
            bracket = false;
        }
    }
    return result;
}
