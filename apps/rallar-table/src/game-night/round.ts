import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import type { View } from '../battleship/battleship.ts';
import type * as BlackHole from '../black-hole/black-hole.ts';
import type * as Checkers from '../checkers/checkers.ts';
import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import type * as FestivalFaces from '../festival-faces/festival-faces.ts';
import type * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import { checkersGame, hexGame } from '../games.ts';
import { harborTilesMetadata } from '../harbor-tiles/harbor-tiles-metadata.ts';
import type * as HarborTiles from '../harbor-tiles/harbor-tiles.ts';
import type * as Hex from '../hex/hex.ts';
import { lanternCaseMetadata } from '../lantern-case/lantern-case-metadata.ts';
import type * as LanternCase from '../lantern-case/lantern-case.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import type * as MistPatrol from '../mist-patrol/mist-patrol.ts';
import { nightMarketMetadata } from '../night-market/night-market-metadata.ts';
import type * as NightMarket from '../night-market/night-market.ts';
import {
    stigespillGames,
    sugorokuGame
} from '../party/games.ts';
import type * as Reversi from '../reversi/reversi.ts';
import { ridgeLinesMetadata } from '../ridge-lines/ridge-lines-metadata.ts';
import type * as RidgeLines from '../ridge-lines/ridge-lines.ts';
import { signalRunsMetadata } from '../signal-runs/signal-runs-metadata.ts';
import type * as SignalRuns from '../signal-runs/signal-runs.ts';
import type * as Stigespill from '../stigespill/stigespill.ts';
import type * as Sugoroku from '../sugoroku/sugoroku.ts';
import type { Match, Seat } from '../table-match.ts';
import { waypointsMetadata } from '../waypoints/waypoints-metadata.ts';
import type * as Waypoints from '../waypoints/waypoints.ts';
import { wordFerriesMetadata } from '../word-ferries/word-ferries-metadata.ts';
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

export const nightGames = {
    [checkersGame.id]: 'Checkers',
    battleship: 'Battleship',
    'black-hole': 'Black Hole',
    stigespill: stigespillGames[0].name,
    'mist-patrol': mistPatrolMetadata.name,
    'signal-runs': signalRunsMetadata.name,
    'harbor-tiles': harborTilesMetadata.name,
    sugoroku: sugorokuGame.name,
    'stigespill-tactical': stigespillGames[1].name,
    'festival-faces': festivalFacesMetadata.name,
    'ridge-lines': ridgeLinesMetadata.name,
    'night-market': nightMarketMetadata.name,
    waypoints: waypointsMetadata.name,
    'lantern-case': lanternCaseMetadata.name,
    'word-ferries': wordFerriesMetadata.name,
    [hexGame.id]: 'Hex',
    reversi: 'Reversi',
    'four-in-a-row': 'Four in a Row'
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
