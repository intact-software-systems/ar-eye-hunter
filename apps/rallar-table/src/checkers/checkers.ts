import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { checkersGame } from '../games.ts';
import type { Seat, TableRules } from '../table-match.ts';
import { boardAfterPath, capturePaths, destinations, files, isKing, rank, sideOf } from './movement.ts';

export type Piece = 'red' | 'redKing' | 'ivory' | 'ivoryKing';
export type Side = 0 | 1;
export const colours = ['Red', 'Ivory'] as const;
export type Board = Readonly<Record<string, Piece | undefined>>;
export interface Position {
    readonly board: Board;
    readonly side: Side;
    readonly quiet: number;
    readonly occurrences: Readonly<Record<string, number>>;
    readonly result?: { readonly winner: Side | 'draw'; readonly reason: string; };
}

export interface CourtView {
    readonly ready: boolean;
    readonly seat: Seat | null;
    readonly position: Position;
}

export const checkers: TableRules<Position, readonly string[]> = {
    ...checkersGame,
    initial: () => createPosition(),
    apply: applyTurn,
    describe: (path) => path.join('–')
};

export function createPosition(board: Board = initialBoard(), side: Side = 0): Position {
    const position: Position = { board: { ...board }, side, quiet: 0, occurrences: { [positionKey(board, side)]: 1 } };
    if (!legalTurns(position).length) {
        return { ...position, result: computeBlockedResult(side) };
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
        return Either.ofRight({ ...next, result: computeBlockedResult(side) });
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

function computeBlockedResult(blocked: Side): Position['result'] {
    return { winner: blocked === 0 ? 1 : 0, reason: colours[blocked] + ' has no legal moves.' };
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

function positionKey(board: Board, side: Side): string {
    const occupied = Object.keys(board).filter((square) => board[square]).sort();
    return `${side}:${occupied.map((square) => `${square}:${board[square]}`).join(',')}`;
}
