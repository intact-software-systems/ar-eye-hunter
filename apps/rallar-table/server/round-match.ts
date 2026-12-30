import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { hasExactKeys } from '../../../packages/shared/api/exact-object-decoding.ts';

import { battleship } from '../src/battleship/battleship.ts';
import { blackHole } from '../src/black-hole/black-hole.ts';
import { checkers } from '../src/checkers/checkers.ts';
import { isPath } from '../src/checkers/is-position.ts';
import { fourInARow } from '../src/four-in-a-row/four-in-a-row.ts';
import * as FourInARow from '../src/four-in-a-row/is-position.ts';
import {
    supportsTurnClock,
    timeExpired,
    type NightGame,
    type PublicPositions,
    type VisibleMatch
} from '../src/game-night/round.ts';
import { createHarborTiles, harborTiles } from '../src/harbor-tiles/harbor-tiles.ts';
import { hex } from '../src/hex/hex.ts';
import * as Hex from '../src/hex/is-position.ts';
import { stigespillGames } from '../src/party/games.ts';
import * as Reversi from '../src/reversi/is-position.ts';
import { reversi } from '../src/reversi/reversi.ts';
import { rollDie } from '../src/roll-die.ts';
import { createStigespill, stigespillDefinitions } from '../src/stigespill/stigespill.ts';
import { createSugoroku, sugoroku } from '../src/sugoroku/sugoroku.ts';
import {
    createMatch,
    playTurn,
    type Match,
    type Outcome,
    type Seat,
    type Turn
} from '../src/table-match.ts';
import type { RoundAccess } from './verify-round.ts';

const harborRules = createHarborTiles([0, 1] as const);
const navalRules = battleship.rules(2);
const strictTurnGames: readonly NightGame[] = ['harbor-tiles', 'sugoroku', 'stigespill', 'stigespill-tactical'];

export type RoundMatch =
    | {
        [Game in keyof PublicPositions]: { readonly game: Game; readonly match: Match<PublicPositions[Game]>; };
    }[keyof PublicPositions]
    | { readonly game: 'battleship'; readonly match: Match<ReturnType<typeof navalRules.initial>>; };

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

export function createRoundMatch(game: NightGame, id: string): RoundMatch {
    switch (game) {
        case 'harbor-tiles':
            return { game, match: createMatch(harborRules, id) };
        case 'sugoroku':
            return { game, match: createMatch(createSugoroku([0, 1] as const, rollDie), id) };
        case 'stigespill':
        case 'stigespill-tactical': {
            const variant = stigespillGames[game === 'stigespill' ? 0 : 1];
            return { game, match: createMatch(createStigespill(variant, [0, 1] as const, rollDie), id) };
        }
        case 'black-hole':
            return { game, match: createMatch(blackHole.rules(2), id) };
        case 'checkers':
            return { game, match: createMatch(checkers, id) };
        case 'hex':
            return { game, match: createMatch(hex, id) };
        case 'reversi':
            return { game, match: createMatch(reversi, id) };
        case 'four-in-a-row':
            return { game, match: createMatch(fourInARow, id) };
        case 'battleship':
            return { game, match: createMatch(navalRules, id) };
    }
}

export function computeRoundAction(
    play: RoundMatch,
    { seat, paused, action, turnDeadline, now }: RoundAction
): RoundDecision {
    if (supportsTurnClock(play.game) && turnDeadline !== undefined && now >= turnDeadline) {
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
        case 'harbor-tiles':
            return true;
        default:
            return next.match.position.side !== previous.match.position.side;
    }
}

export function isRoundPaused(play: RoundMatch | undefined, connected: readonly Seat[], timed: boolean) {
    if (!play || play.match.result) {
        return false;
    }
    return timed ? !connected.includes(play.match.position.side) : connected.length < 2;
}

export function compareSeats(left: RoundAccess, right: RoundAccess) {
    return Number(left.offerRevision) - Number(right.offerRevision) ||
        (left.principalId < right.principalId ? -1 : 1);
}

export function resolveSeat(roster: readonly RoundAccess[], access: RoundAccess): Seat | null {
    const seat = roster.findIndex((player) =>
        player.principalId === access.principalId && player.offerRevision === access.offerRevision
    );
    return seat === 0 || seat === 1 ? seat : null;
}

export function computeRoundTurn(play: RoundMatch, turn: Turn<ApiJsonValue>, roll = rollDie): RoundMatch {
    const { game, match } = play;
    const { action } = turn;
    switch (game) {
        case 'harbor-tiles':
            return harborTiles.isAction(action)
                ? { game, match: playTurn(harborRules, match, { ...turn, action }) }
                : play;
        case 'sugoroku':
            return sugoroku.isAction(action)
                ? { game, match: playTurn(createSugoroku([0, 1] as const, roll), match, { ...turn, action }) }
                : play;
        case 'stigespill':
        case 'stigespill-tactical': {
            const index = game === 'stigespill' ? 0 : 1;
            const rules = createStigespill(stigespillGames[index], [0, 1] as const, roll);
            return stigespillDefinitions[index].isAction(action)
                ? { game, match: playTurn(rules, match, { ...turn, action }) }
                : play;
        }
        case 'black-hole':
            return blackHole.isAction(action)
                ? { game, match: playTurn(blackHole.rules(2), match, { ...turn, action }) }
                : play;
        case 'checkers':
            return isPath(action) ? { game, match: playTurn(checkers, match, { ...turn, action }) } : play;
        case 'hex':
            return Hex.isAction(action) ? { game, match: playTurn(hex, match, { ...turn, action }) } : play;
        case 'reversi':
            return Reversi.isAction(action) ? { game, match: playTurn(reversi, match, { ...turn, action }) } : play;
        case 'four-in-a-row':
            return FourInARow.isAction(action)
                ? { game, match: playTurn(fourInARow, match, { ...turn, action }) }
                : play;
        case 'battleship':
            return battleship.isAction(action)
                ? { game, match: playTurn(navalRules, match, { ...turn, action }) }
                : play;
    }
}

export function toVisibleMatch(game: NightGame, play: RoundMatch | undefined, seat: Seat | null): VisibleMatch {
    if (!play) {
        return { game };
    }
    if (play.game !== 'battleship') {
        return play;
    }
    const { id, history, revision, result } = play.match;
    const view = battleship.view(play.match.position, seat ?? 0);
    const { side, settingUp, shots, incoming } = view;
    const position = seat === null ? { side, settingUp, shots, incoming, result } : view;
    return { game: play.game, match: { id, history, revision, result, position } };
}
