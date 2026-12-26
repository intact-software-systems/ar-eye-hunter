import type { Seat } from '../table-match.ts';
import type {
    Action,
    Piece,
    Position
} from './hnefatafl.ts';

export const corners = [0, 10, 110, 120];
export const throne = 60;
export const directions = [1, -1, 11, -11];

export function step(square: number, direction: number): number {
    const next = square + direction;
    if (next < 0 || next > 120 || Math.abs(next % 11 - square % 11) > 1) {
        return -1;
    }
    return next;
}

export function owns(piece: Piece | null, side: Seat): boolean {
    return piece !== null && (side === 0 ? piece === 'attacker' : piece !== 'attacker');
}

export function legalTurns(position: Position): readonly Action[] {
    if (position.result) {
        return [];
    }
    const moves: Action[] = [];
    for (const [from, piece] of position.board.entries()) {
        if (!owns(piece, position.side)) {
            continue;
        }
        for (const direction of directions) {
            for (let to = step(from, direction); to !== -1 && !position.board[to]; to = step(to, direction)) {
                if (piece === 'king' || (to !== throne && !corners.includes(to))) {
                    moves.push({ from, to });
                }
            }
        }
    }
    return moves;
}

export function positionKey(position: Position): string {
    return position.side + position.board.map((piece) => piece?.[0] ?? '.').join('');
}
