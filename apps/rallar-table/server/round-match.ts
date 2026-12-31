import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

import { battleship } from '../src/battleship/battleship.ts';
import { blackHole } from '../src/black-hole/black-hole.ts';
import { checkers } from '../src/checkers/checkers.ts';
import { isPath } from '../src/checkers/is-position.ts';
import { fourInARow } from '../src/four-in-a-row/four-in-a-row.ts';
import * as FourInARow from '../src/four-in-a-row/is-position.ts';
import {
    type NightGame,
    type PublicPositions,
    type VisibleMatch
} from '../src/game-night/round.ts';
import { createHarborTiles, harborTiles } from '../src/harbor-tiles/harbor-tiles.ts';
import { hex } from '../src/hex/hex.ts';
import * as Hex from '../src/hex/is-position.ts';
import * as MistPatrol from '../src/mist-patrol/mist-patrol.ts';
import { stigespillGames } from '../src/party/games.ts';
import * as Reversi from '../src/reversi/is-position.ts';
import { reversi } from '../src/reversi/reversi.ts';
import { rollDie } from '../src/roll-die.ts';
import {
    createSignalRuns,
    signalRuns,
    toView
} from '../src/signal-runs/signal-runs.ts';
import { createStigespill, stigespillDefinitions } from '../src/stigespill/stigespill.ts';
import { createSugoroku, sugoroku } from '../src/sugoroku/sugoroku.ts';
import {
    createMatch,
    playTurn,
    type Match,
    type Seat,
    type Turn
} from '../src/table-match.ts';
import type { RoundAccess } from './verify-round.ts';

const harborRules = createHarborTiles([0, 1] as const);
const patrolRules = MistPatrol.mistPatrol.rules(2);
const signalRules = createSignalRuns([0, 1] as const);
const navalRules = battleship.rules(2);
export type RoundMatch =
    | {
        [Game in keyof PublicPositions]: { readonly game: Game; readonly match: Match<PublicPositions[Game]>; };
    }[keyof PublicPositions]
    | { readonly game: 'mist-patrol'; readonly match: Match<MistPatrol.Position>; }
    | { readonly game: 'signal-runs'; readonly match: Match<ReturnType<typeof signalRules.initial>>; }
    | { readonly game: 'battleship'; readonly match: Match<ReturnType<typeof navalRules.initial>>; };

export function createRoundMatch(game: NightGame, id: string): RoundMatch {
    switch (game) {
        case 'mist-patrol':
            return { game, match: createMatch(patrolRules, id) };
        case 'signal-runs':
            return { game, match: createMatch(signalRules, id) };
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
        case 'mist-patrol':
            return MistPatrol.mistPatrol.isAction(action)
                ? { game, match: playTurn(patrolRules, match, { ...turn, action }) }
                : play;
        case 'signal-runs':
            return signalRuns.isAction(action)
                ? { game, match: playTurn(signalRules, match, { ...turn, action }) }
                : play;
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
    if (play.game === 'mist-patrol') {
        const { match } = play;
        return {
            game: play.game,
            match: { ...match, position: MistPatrol.toView(match.position, match.result ? null : seat) }
        };
    }
    if (play.game === 'signal-runs') {
        const { match } = play;
        return { game: play.game, match: { ...match, position: toView(match.position, match.result ? null : seat) } };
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
