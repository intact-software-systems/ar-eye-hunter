import type { Board, Piece, Side } from './checkers.ts';
interface DestinationQuery {
    readonly board: Board;
    readonly square: string;
    readonly piece: Piece;
    readonly distance: 1 | 2;
}

export const files = 'abcdefgh';

export function rank(square: string): number {
    return Number(square[1]);
}

export function sideOf(piece: Piece): Side {
    return piece === 'red' || piece === 'redKing' ? 0 : 1;
}

export function isKing(piece: Piece): boolean {
    return piece === 'redKing' || piece === 'ivoryKing';
}

function crown(piece: Piece, square: string): Piece {
    if (piece === 'red' && rank(square) === 8) {
        return 'redKing';
    }
    if (piece === 'ivory' && rank(square) === 1) {
        return 'ivoryKing';
    }
    return piece;
}

export function destinations({ board, square, piece, distance }: DestinationQuery): string[] {
    const landings: string[] = [];
    const column = files.indexOf(square[0]);
    const row = rank(square);
    const directions = isKing(piece) ? [-1, 1] : [sideOf(piece) === 0 ? 1 : -1];
    for (const horizontal of [-1, 1]) {
        for (const vertical of directions) {
            const targetColumn = column + horizontal * distance;
            const targetRow = row + vertical * distance;
            if (targetColumn < 0 || targetColumn >= 8 || targetRow < 1 || targetRow > 8) {
                continue;
            }
            const landing = `${files[targetColumn]}${targetRow}`;
            if (board[landing]) {
                continue;
            }
            if (distance === 2) {
                const captured = board[`${files[column + horizontal]}${row + vertical}`];
                if (!captured || sideOf(captured) === sideOf(piece)) {
                    continue;
                }
            }
            landings.push(landing);
        }
    }
    return landings;
}

export function capturePaths(board: Board, piece: Piece, path: string[]): string[][] {
    const from = path[path.length - 1];
    const landings = destinations({ board, square: from, piece, distance: 2 });
    if (!landings.length) {
        return path.length > 1 ? [path] : [];
    }
    const paths: string[][] = [];
    for (const landing of landings) {
        const extended = [...path, landing];
        if (crown(piece, landing) !== piece) {
            paths.push(extended);
        }
        else {
            paths.push(...capturePaths(boardAfterPath(board, [from, landing]), piece, extended));
        }
    }
    return paths;
}

export function boardAfterPath(board: Board, path: readonly string[]): Board {
    const moved = { ...board };
    for (let index = 1; index < path.length; index++) {
        const from = path[index - 1];
        const landing = path[index];
        const piece = moved[from];
        if (!piece) {
            throw new Error('Legal path has no moving piece.');
        }
        delete moved[from];
        if (Math.abs(rank(landing) - rank(from)) === 2) {
            const middleColumn = (files.indexOf(from[0]) + files.indexOf(landing[0])) / 2;
            const middleRow = (rank(from) + rank(landing)) / 2;
            delete moved[`${files[middleColumn]}${middleRow}`];
        }
        moved[landing] = crown(piece, landing);
    }
    return moved;
}
