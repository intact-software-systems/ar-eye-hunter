import { Either } from '@shared/resilience/Either.ts';

export type Piece = 'red' | 'redKing' | 'ivory' | 'ivoryKing';
export type Side = 0 | 1;
export type Board = Readonly<Record<string, Piece | undefined>>;
export interface Position {
    readonly board: Board;
    readonly side: Side;
    readonly quiet: number;
    readonly occurrences: Readonly<Record<string, number>>;
    readonly result?: { readonly winner: Side | 'draw'; readonly reason: string; };
}

interface DestinationQuery {
    readonly board: Board;
    readonly square: string;
    readonly piece: Piece;
    readonly distance: 1 | 2;
}

const files = 'abcdefgh';

export function createPosition(board: Board = initialBoard(), side: Side = 0): Position {
    const position: Position = { board: { ...board }, side, quiet: 0, occurrences: { [positionKey(board, side)]: 1 } };
    if (!legalTurns(position).length) {
        return { ...position, result: { winner: side === 0 ? 1 : 0, reason: 'No legal moves.' } };
    }
    return position;
}

export function legalTurns(position: Position): readonly (readonly string[])[] {
    if (position.result) {
        return [];
    }
    const captures: string[][] = [];
    const quiet: string[][] = [];
    for (const square of Object.keys(position.board).sort()) {
        const piece = position.board[square];
        if (!piece || sideOf(piece) !== position.side) {
            continue;
        }
        captures.push(...capturePaths(position.board, piece, [square]));
        for (const landing of destinations({ board: position.board, square, piece, distance: 1 })) {
            quiet.push([square, landing]);
        }
    }
    return captures.length ? captures : quiet;
}

export function preview(position: Position, path: readonly string[]): { board: Board; next: readonly string[]; } {
    const matching = legalTurns(position).filter((turn) => path.every((square, index) => turn[index] === square));
    if (!matching.length) {
        return { board: position.board, next: [] };
    }
    const next = new Set<string>();
    for (const turn of matching) {
        const square = turn[path.length];
        if (square) {
            next.add(square);
        }
    }
    return { board: boardAfterPath(position.board, path), next: [...next] };
}

export function applyTurn(position: Position, path: readonly string[]): Either<string, Position> {
    if (
        !legalTurns(position).some((turn) =>
            turn.length === path.length && turn.every((square, index) => square === path[index])
        )
    ) {
        return Either.ofLeft('Choose a complete legal turn.');
    }
    const piece = position.board[path[0]];
    const board = boardAfterPath(position.board, path);
    const side = position.side === 0 ? 1 : 0;
    const capture = Math.abs(rank(path[1]) - rank(path[0])) === 2;
    const quiet = capture || !piece || !isKing(piece) ? 0 : position.quiet + 1;
    const key = positionKey(board, side);
    const repetitions = (position.occurrences[key] ?? 0) + 1;
    const next: Position = { board, side, quiet, occurrences: { ...position.occurrences, [key]: repetitions } };
    if (!legalTurns(next).length) {
        return Either.ofRight({ ...next, result: { winner: position.side, reason: 'Opponent has no legal moves.' } });
    }
    if (repetitions >= 3) {
        return Either.ofRight({ ...next, result: { winner: 'draw', reason: 'Position repeated three times.' } });
    }
    if (quiet >= 80) {
        return Either.ofRight({
            ...next,
            result: { winner: 'draw', reason: '80 turns without a capture or man moving.' }
        });
    }
    return Either.ofRight(next);
}

function initialBoard(): Board {
    const board: Record<string, Piece> = {};
    for (let row = 1; row <= 8; row++) {
        for (let column = 0; column < 8; column++) {
            if ((column + row) % 2 === 1 && (row <= 3 || row >= 6)) {
                board[`${files[column]}${row}`] = row <= 3 ? 'red' : 'ivory';
            }
        }
    }
    return board;
}

function rank(square: string): number {
    return Number(square[1]);
}

function sideOf(piece: Piece): Side {
    return piece === 'red' || piece === 'redKing' ? 0 : 1;
}

function isKing(piece: Piece): boolean {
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

function positionKey(board: Board, side: Side): string {
    const occupied = Object.keys(board).filter((square) => board[square]).sort();
    return `${side}:${occupied.map((square) => `${square}:${board[square]}`).join(',')}`;
}

function destinations({ board, square, piece, distance }: DestinationQuery): string[] {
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

function capturePaths(board: Board, piece: Piece, path: string[]): string[][] {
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

function boardAfterPath(board: Board, path: readonly string[]): Board {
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
