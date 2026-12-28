import type { Position } from './hnefatafl.ts';
import {
    corners,
    directions,
    step,
    throne
} from './movement.ts';
export function hasExitFort(board: Position['board'], king: number): boolean {
    const interior = new Set([king]);
    const guards = new Set<number>();
    for (const square of interior) {
        for (const direction of directions) {
            const next = step(square, direction);
            if (next === -1) {
                continue;
            }
            if (board[next] === 'attacker') {
                return false;
            }
            if (board[next] === 'defender') {
                guards.add(next);
            }
            else {
                interior.add(next);
            }
        }
    }
    if (interior.size === 1 || !guards.size) {
        return false;
    }
    const safe = (square: number) =>
        square === -1 || board[square] === 'defender' ||
        interior.has(square) && !corners.includes(square) && square !== throne;
    for (const guard of guards) {
        for (const axis of [1, 11]) {
            if (!safe(step(guard, axis)) && !safe(step(guard, -axis))) {
                return false;
            }
        }
    }
    return true;
}
