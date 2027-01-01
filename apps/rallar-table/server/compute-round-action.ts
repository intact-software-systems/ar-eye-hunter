import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../packages/shared/api/exact-object-decoding.ts';

import {
    timeExpired,
    type NightGame
} from '../src/game-night/round.ts';
import { rotatingGames } from '../src/game-night/table-layout.ts';
import { goGames } from '../src/party/games.ts';
import type { Outcome, Seat } from '../src/table-match.ts';
import { computeRoundTurn, type RoundMatch } from './round-match.ts';

interface RoundAction {
    readonly seat: Seat | null;
    readonly paused: boolean;
    readonly action: ApiJsonValue | undefined;
    readonly turnDeadline: number | undefined;
    readonly now: number;
}

interface RoundDecision {
    readonly play: RoundMatch;
    readonly interrupted: boolean;
}

const strictTurnGames: readonly NightGame[] = [
    ...rotatingGames,
    ...goGames.map(({ id }) => id),
    'ludo',
    'chinese-checkers',
    'backgammon',
    'dominoes',
    'chess',
    'shogi',
    'xiangqi',
    'mist-patrol',
    'signal-runs',
    'harbor-tiles',
    'sugoroku',
    'stigespill',
    'stigespill-tactical'
];

export function computeRoundAction(
    play: RoundMatch,
    { seat, paused, action, turnDeadline, now }: RoundAction
): RoundDecision {
    if (turnDeadline !== undefined && now >= turnDeadline) {
        return { play: expireTurn(play), interrupted: false };
    }
    const unchanged = { play, interrupted: false };
    if (seat === null || !isApiJsonObject(action)) {
        return unchanged;
    }
    const { id, revision, kind } = action;
    if (kind === 'interrupt') {
        return { play, interrupted: id === play.match.id && revision === play.match.revision };
    }
    if (paused || kind !== 'turn' || typeof id !== 'string' || typeof revision !== 'number') {
        return unchanged;
    }
    if (
        strictTurnGames.includes(play.game) &&
        !hasExactKeys(action, ['kind', 'id', 'revision', 'action'])
    ) {
        return unchanged;
    }
    return { play: computeRoundTurn(play, { id, revision, seat, action: action.action }), interrupted: false };
}

function expireTurn<Play extends RoundMatch>(play: Play): Play {
    const { match } = play;
    const result: Outcome = { winner: match.position.side === 0 ? 1 : 0, reason: timeExpired };
    return { ...play, match: { ...match, revision: match.revision + 1, result } };
}

export function completedTurn(previous: RoundMatch, next: RoundMatch) {
    if (next.match.revision === previous.match.revision) {
        return false;
    }
    switch (next.game) {
        case 'sugoroku':
            return !next.match.position.choosing;
        case 'lantern-case':
        case 'night-market':
        case 'ridge-lines':
        case 'harbor-tiles':
        case 'reversi':
        case 'ludo':
        case 'chinese-checkers':
        case 'go':
        case 'go-13':
        case 'go-19':
        case 'mancala':
            return true;
        default:
            return next.match.position.side !== previous.match.position.side;
    }
}
