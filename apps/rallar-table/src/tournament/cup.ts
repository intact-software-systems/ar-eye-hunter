import type { ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import type { NightGame, RoundView } from '../game-night/round.ts';
import type { Seat, Turn } from '../table-match.ts';
import type { Draw, DrawMatch } from './draw.ts';

export interface CupAttempt {
    readonly slot: number;
    readonly attempt: number;
}

export type CupCommand =
    & CupAttempt
    & (
        | { readonly type: 'call'; readonly station: 1 | 2 | null; }
        | { readonly type: 'reschedule'; }
        | { readonly type: 'ready'; readonly seat: Seat; }
        | ({ readonly type: 'turn'; } & Turn<ApiJsonValue>)
    );

export interface CupState {
    readonly mixedGames: boolean;
    readonly game: 'four-in-a-row' | 'checkers';
    readonly tableCount: number;
    readonly draw: Draw;
}

export interface CupView extends CupState {
    readonly assignments: readonly AssignmentView[];
}

export interface CupAssignment extends CupAttempt {
    readonly table: number;
    readonly station: 1 | 2 | null;
    readonly players: readonly [number, number];
    readonly ready: readonly Seat[];
}

export interface AssignmentView extends CupAssignment {
    readonly allowed: readonly Seat[];
    readonly view: RoundView;
}

export function gameFor(cup: CupState, match: DrawMatch) {
    const rounds = [...new Set(cup.draw.matches.map((entry) => entry.round))];
    if (cup.mixedGames && rounds.indexOf(match.round) % 2 === 1) {
        return cup.game === 'checkers' ? 'four-in-a-row' : 'checkers';
    }
    return cup.game;
}

export function isCupGame(game: NightGame): game is CupState['game'] {
    return game === 'four-in-a-row' || game === 'checkers';
}
