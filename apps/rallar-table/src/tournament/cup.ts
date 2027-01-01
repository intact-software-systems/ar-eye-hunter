import type { ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import type { NightGame, RoundView } from '../game-night/round.ts';
import { rotatingGames } from '../game-night/table-layout.ts';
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
        | { readonly type: 'physical'; }
        | { readonly type: 'report'; readonly seat: Seat; readonly outcome: number | 'draw'; }
        | { readonly type: 'witness'; }
        | { readonly type: 'ready'; readonly seat: Seat; }
        | ({ readonly type: 'turn'; } & Turn<ApiJsonValue>)
    );

export interface CupState {
    readonly mixedGames: boolean;
    readonly game:
        | typeof rotatingGames[number]
        | 'mist-patrol'
        | 'signal-runs'
        | 'harbor-tiles'
        | 'sugoroku'
        | 'four-in-a-row'
        | 'checkers'
        | 'black-hole'
        | 'stigespill'
        | 'stigespill-tactical';
    readonly tableCount: number;
    readonly draw: Draw;
}

export interface CupView extends CupState {
    readonly assignments: readonly AssignmentView[];
    readonly finishes: readonly AssignmentView[];
}

export interface PhysicalReport {
    readonly reports: readonly [number | 'draw' | null, number | 'draw' | null];
    readonly needsWitness: boolean;
}

export interface CupAssignment extends CupAttempt {
    readonly physical: PhysicalReport | null;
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
        return alternateGame(cup.game);
    }
    return cup.game;
}

const partners = {
    'night-market': 'waypoints',
    waypoints: 'night-market',
    'festival-faces': 'ridge-lines',
    'ridge-lines': 'festival-faces',
    'lantern-case': 'word-ferries',
    'word-ferries': 'lantern-case'
} as const satisfies Record<typeof rotatingGames[number], typeof rotatingGames[number]>;

function isRotatingGame(game: NightGame): game is typeof rotatingGames[number] {
    return rotatingGames.some((id) => id === game);
}

export function alternateGame(game: CupState['game']) {
    if (isRotatingGame(game)) {
        return partners[game];
    }
    return game === 'checkers' ? 'four-in-a-row' : 'checkers';
}

export function isCupGame(game: NightGame): game is CupState['game'] {
    return isRotatingGame(game) || game === 'mist-patrol' || game === 'signal-runs' ||
        game === 'harbor-tiles' || game === 'sugoroku' ||
        game === 'four-in-a-row' ||
        game === 'checkers' ||
        game === 'black-hole' ||
        game === 'stigespill' ||
        game === 'stigespill-tactical';
}

export function physicalStatus({ reports: [first, second] }: PhysicalReport) {
    if (first === null || second === null) {
        return 'pending';
    }
    return first === second ? 'agreed' : 'disputed';
}

export function equipmentLabel({ physical, station }: CupAssignment) {
    return physical ? 'Physical board' : station ? 'Station ' + station : 'Phones';
}

export function reportLabel(report: PhysicalReport) {
    const status = physicalStatus(report);
    return status === 'disputed'
        ? 'Disputed result'
        : status === 'agreed'
        ? 'Awaiting witness'
        : 'Awaiting confirmation';
}
