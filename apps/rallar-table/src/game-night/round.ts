import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import { serverGames } from '../../public-description.ts';
import type { View } from '../battleship/battleship.ts';
import type * as BlackHole from '../black-hole/black-hole.ts';
import type * as Checkers from '../checkers/checkers.ts';
import type * as FestivalFaces from '../festival-faces/festival-faces.ts';
import type * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import {
    checkersGame,
    fourInARowGame,
    hexGame,
    reversiGame
} from '../games.ts';
import type * as HarborTiles from '../harbor-tiles/harbor-tiles.ts';
import type * as Hex from '../hex/hex.ts';
import type * as LanternCase from '../lantern-case/lantern-case.ts';
import type * as MistPatrol from '../mist-patrol/mist-patrol.ts';
import type * as NightMarket from '../night-market/night-market.ts';
import type * as Reversi from '../reversi/reversi.ts';
import type * as RidgeLines from '../ridge-lines/ridge-lines.ts';
import type * as SignalRuns from '../signal-runs/signal-runs.ts';
import type * as Stigespill from '../stigespill/stigespill.ts';
import type * as Sugoroku from '../sugoroku/sugoroku.ts';
import type { Match, Seat } from '../table-match.ts';
import type * as Waypoints from '../waypoints/waypoints.ts';
import type * as WordFerries from '../word-ferries/word-ferries.ts';
import { courtGames, isCourtGame, rotatingGames } from './table-layout.ts';

export interface PublicPositions {
    readonly 'night-market': NightMarket.Position<Seat>;
    readonly 'ridge-lines': RidgeLines.Position<Seat>;
    readonly 'harbor-tiles': HarborTiles.Position<Seat>;
    readonly sugoroku: Sugoroku.Position<Seat>;
    readonly stigespill: Stigespill.Position<Seat>;
    readonly 'stigespill-tactical': Stigespill.Position<Seat>;
    readonly 'black-hole': BlackHole.Position;
    readonly checkers: Checkers.Position;
    readonly hex: Hex.Position;
    readonly reversi: Reversi.Position;
    readonly 'four-in-a-row': FourInARow.Position;
}

/** The games of Table's own evenings. The standalone Game Night offers `replayedGames`. */
export const nightGames = {
    [checkersGame.id]: checkersGame.name,
    battleship: serverGames.battleship.name,
    'black-hole': serverGames.blackHole.name,
    stigespill: serverGames.stigespill.name,
    'mist-patrol': serverGames.mistPatrol.name,
    'signal-runs': serverGames.signalRuns.name,
    'harbor-tiles': serverGames.harborTiles.name,
    sugoroku: serverGames.sugoroku.name,
    'stigespill-tactical': serverGames.stigespillTactical.name,
    'festival-faces': serverGames.festivalFaces.name,
    'ridge-lines': serverGames.ridgeLines.name,
    'night-market': serverGames.nightMarket.name,
    waypoints: serverGames.waypoints.name,
    'lantern-case': serverGames.lanternCase.name,
    'word-ferries': serverGames.wordFerries.name,
    [hexGame.id]: hexGame.name,
    reversi: reversiGame.name,
    'four-in-a-row': fourInARowGame.name
} satisfies Record<
    | keyof PublicPositions
    | 'word-ferries'
    | 'lantern-case'
    | 'waypoints'
    | 'festival-faces'
    | 'battleship'
    | 'signal-runs'
    | 'mist-patrol',
    string
>;
export const activityNames = { ...nightGames, hearts: 'Hearts' };
export type NightGame = keyof typeof nightGames;

export function isNightGame(value: unknown): value is NightGame {
    return typeof value === 'string' && Object.hasOwn(nightGames, value);
}

export const turnSeconds = 30;
export const timeExpired = 'Time expired';

export function supportsTurnClock(game: string) {
    return rotatingGames.some((entry) => entry === game) ||
        game === 'mist-patrol' || game === 'signal-runs' || game === 'harbor-tiles' || game === 'sugoroku' ||
        game === 'four-in-a-row' ||
        game === 'black-hole' ||
        game === 'stigespill' ||
        game === 'stigespill-tactical';
}

export function nightTitle(game: NightGame, host: string, settings?: Pick<NightTitle, 'timed' | 'secondGame'>) {
    const { timed, secondGame } = settings ?? {};
    if (secondGame) {
        return nightGames[game] + ' + ' + activityNames[secondGame] + ' · ' + host;
    }
    return nightGames[game] + (timed && supportsTurnClock(game) ? ' (' + turnSeconds + 's)' : '') + ' · ' + host;
}

export interface NightTitle {
    readonly game: NightGame;
    readonly host: string;
    readonly secondGame?: NightGame | 'hearts';
    readonly timed: boolean;
}

export function readNightTitle(value: string): NightTitle | undefined {
    const hearts = nightTitle('checkers', '', { timed: false, secondGame: 'hearts' });
    if (value.startsWith(hearts) && value.length > hearts.length) {
        return { game: 'checkers', secondGame: 'hearts', host: value.slice(hearts.length), timed: false };
    }
    for (const game of courtGames) {
        for (const secondGame of courtGames) {
            const prefix = nightTitle(game, '', { timed: false, secondGame });
            if (game !== secondGame && value.startsWith(prefix) && value.length > prefix.length) {
                return { game, secondGame, host: value.slice(prefix.length), timed: false };
            }
        }
    }
    for (const game of Object.keys(nightGames)) {
        if (!isNightGame(game)) {
            continue;
        }
        if (supportsTurnClock(game)) {
            const timedPrefix = nightTitle(game, '', { timed: true });
            if (value.startsWith(timedPrefix) && value.length > timedPrefix.length) {
                return { game, host: value.slice(timedPrefix.length), timed: true };
            }
        }
        const prefix = nightTitle(game, '');
        if (value.startsWith(prefix) && value.length > prefix.length) {
            return { game, host: value.slice(prefix.length), timed: false };
        }
    }
    return undefined;
}

export function readRotation(courts: RoomEvent.View['courts'], title: string): readonly NightGame[] {
    const [first, second] = courts.map((court) => court.activity);
    if (!isCourtGame(first) || !isCourtGame(second)) {
        return [];
    }
    if (first !== second) {
        return [first, second];
    }
    // A restarted referee can first see both courts on the same game. Only the
    // Table invitation then names the second choice. Room Events enforces the original pair.
    const opening = readNightTitle(title);
    if (
        opening && isCourtGame(opening.game) && isCourtGame(opening.secondGame) &&
        (first === opening.game || first === opening.secondGame)
    ) {
        return [opening.game, opening.secondGame];
    }
    return [first];
}

interface RoundState {
    readonly turnDeadline?: number;
    readonly seat: Seat | null;
    readonly ready: number;
    readonly paused: boolean;
    readonly interrupted: boolean;
}

export type VisibleMatch =
    | {
        [Game in keyof PublicPositions]: { readonly game: Game; readonly match?: Match<PublicPositions[Game]>; };
    }[keyof PublicPositions]
    | { readonly game: 'lantern-case'; readonly match?: Match<LanternCase.View<Seat>>; }
    | { readonly game: 'word-ferries'; readonly match?: Match<WordFerries.View<Seat>>; }
    | { readonly game: 'waypoints'; readonly match?: Match<Waypoints.View<Seat>>; }
    | { readonly game: 'festival-faces'; readonly match?: Match<FestivalFaces.View<Seat>>; }
    | { readonly game: 'mist-patrol'; readonly match?: Match<MistPatrol.View>; }
    | { readonly game: 'signal-runs'; readonly match?: Match<SignalRuns.View<Seat>>; }
    | { readonly game: 'battleship'; readonly match?: Match<View | Omit<View, 'fleet'>>; };

export type RoundView = RoundState & VisibleMatch;
