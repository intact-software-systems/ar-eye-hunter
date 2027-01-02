import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { requireExactKeys } from '@shared/api/exact-object-decoding.ts';

import type { Match } from '../table-match.ts';
import type { Piece, Position, Side } from './checkers.ts';
import { isBoard } from './is-position.ts';

/** What people outside the room see of a match. */
export interface PublicCheckers extends ApiJsonObject {
    /** The squares with a piece on them. */
    readonly board: Readonly<Record<string, Piece>>;
    /** Whose turn it is, or was when the match ended. */
    readonly turn: Side;
    /** Null while the match goes on. */
    readonly winner: Side | 'draw' | null;
}

/** Names every field that leaves the room. */
export function toPublicCheckers({ position, result }: Match<Position>): PublicCheckers {
    return {
        board: Object.fromEntries(
            Object.entries(position.board).flatMap(([square, piece]) => piece ? [[square, piece]] : [])
        ),
        turn: position.side,
        winner: result?.winner ?? null
    };
}

/** Takes what `toPublicCheckers` gives and throws for anything else. */
export function decodePublicCheckers(view: ApiJsonObject): PublicCheckers {
    requireExactKeys(view, ['board', 'turn', 'winner'], 'Public Checkers');
    const { board } = view;
    if (!isBoard(board)) {
        throw new TypeError('Expected a board');
    }
    return {
        board,
        turn: decodeChoice(view.turn, [0, 1]),
        winner: decodeChoice(view.winner, [0, 1, 'draw', null])
    };
}

function decodeChoice<Choice extends ApiJsonValue>(value: ApiJsonValue, choices: readonly Choice[]): Choice {
    const choice = choices.find((choice) => choice === value);
    if (choice === undefined) {
        throw new TypeError('Unknown choice');
    }
    return choice;
}
