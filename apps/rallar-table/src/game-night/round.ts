import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import type * as Backgammon from '../backgammon/legal-turns.ts';
import type { View } from '../battleship/battleship.ts';
import type * as BlackHole from '../black-hole/black-hole.ts';
import type * as Checkers from '../checkers/checkers.ts';
import type * as Chess from '../chess/chess.ts';
import type * as ChineseCheckers from '../chinese-checkers/chinese-checkers.ts';
import type * as Dominoes from '../dominoes/dominoes.ts';
import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import type * as FestivalFaces from '../festival-faces/festival-faces.ts';
import type * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import {
    backgammonGame,
    checkersGame,
    chessGame,
    fourInARowGame,
    hexGame,
    hnefataflGame,
    mancalaGame,
    morrisGame,
    reversiGame,
    shogiGame,
    xiangqiGame
} from '../games.ts';
import type * as Go from '../go/go.ts';
import { harborTilesMetadata } from '../harbor-tiles/harbor-tiles-metadata.ts';
import type * as HarborTiles from '../harbor-tiles/harbor-tiles.ts';
import type * as Hex from '../hex/hex.ts';
import type * as Hnefatafl from '../hnefatafl/hnefatafl.ts';
import { lanternCaseMetadata } from '../lantern-case/lantern-case-metadata.ts';
import type * as LanternCase from '../lantern-case/lantern-case.ts';
import type * as Ludo from '../ludo/ludo.ts';
import type * as Mancala from '../mancala/mancala.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import type * as MistPatrol from '../mist-patrol/mist-patrol.ts';
import type * as Morris from '../morris/morris.ts';
import { nightMarketMetadata } from '../night-market/night-market-metadata.ts';
import type * as NightMarket from '../night-market/night-market.ts';
import {
    battleshipGame,
    blackHoleGame,
    chineseCheckersGame,
    dominoesGame,
    go13Game,
    go19Game,
    goGame,
    goGames,
    ludoGame,
    stigespillGames,
    sugorokuGame
} from '../party/games.ts';
import type * as Reversi from '../reversi/reversi.ts';
import { ridgeLinesMetadata } from '../ridge-lines/ridge-lines-metadata.ts';
import type * as RidgeLines from '../ridge-lines/ridge-lines.ts';
import type * as Shogi from '../shogi/shogi.ts';
import { signalRunsMetadata } from '../signal-runs/signal-runs-metadata.ts';
import type * as SignalRuns from '../signal-runs/signal-runs.ts';
import type * as Stigespill from '../stigespill/stigespill.ts';
import type * as Sugoroku from '../sugoroku/sugoroku.ts';
import type { Match, Seat } from '../table-match.ts';
import { waypointsMetadata } from '../waypoints/waypoints-metadata.ts';
import type * as Waypoints from '../waypoints/waypoints.ts';
import { wordFerriesMetadata } from '../word-ferries/word-ferries-metadata.ts';
import type * as WordFerries from '../word-ferries/word-ferries.ts';
import type * as Xiangqi from '../xiangqi/xiangqi.ts';
import { courtGames, isEventGame } from './table-layout.ts';

export interface PublicPositions {
    readonly backgammon: Backgammon.Position;
    readonly ludo: Ludo.Position<Seat>;
    readonly 'chinese-checkers': ChineseCheckers.Position<Seat>;
    readonly 'night-market': NightMarket.Position<Seat>;
    readonly 'ridge-lines': RidgeLines.Position<Seat>;
    readonly 'harbor-tiles': HarborTiles.Position<Seat>;
    readonly sugoroku: Sugoroku.Position<Seat>;
    readonly stigespill: Stigespill.Position<Seat>;
    readonly 'stigespill-tactical': Stigespill.Position<Seat>;
    readonly 'black-hole': BlackHole.Position;
    readonly checkers: Checkers.Position;
    readonly xiangqi: Xiangqi.Position;
    readonly shogi: Shogi.Position;
    readonly chess: Chess.Position;
    readonly go: Go.Position;
    readonly 'go-13': Go.Position;
    readonly 'go-19': Go.Position;
    readonly hex: Hex.Position;
    readonly 'nine-mens-morris': Morris.Position;
    readonly mancala: Mancala.Position;
    readonly hnefatafl: Hnefatafl.Position;
    readonly reversi: Reversi.Position;
    readonly 'four-in-a-row': FourInARow.Position;
}

export const nightGames = {
    [checkersGame.id]: checkersGame.name,
    [battleshipGame.id]: battleshipGame.name,
    [dominoesGame.id]: dominoesGame.name,
    [blackHoleGame.id]: blackHoleGame.name,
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
    [hexGame.id]: hexGame.name,
    [reversiGame.id]: reversiGame.name,
    [fourInARowGame.id]: fourInARowGame.name,
    [morrisGame.id]: morrisGame.name,
    [mancalaGame.id]: mancalaGame.name,
    [hnefataflGame.id]: hnefataflGame.name,
    [ludoGame.id]: ludoGame.name,
    [chineseCheckersGame.id]: chineseCheckersGame.name,
    [backgammonGame.id]: backgammonGame.name,
    [chessGame.id]: chessGame.name,
    [shogiGame.id]: shogiGame.name,
    [xiangqiGame.id]: xiangqiGame.name,
    [goGame.id]: goGame.name,
    [go13Game.id]: go13Game.name,
    [go19Game.id]: go19Game.name
} satisfies Record<
    | keyof PublicPositions
    | 'word-ferries'
    | 'lantern-case'
    | 'waypoints'
    | 'festival-faces'
    | 'dominoes'
    | 'battleship'
    | 'signal-runs'
    | 'mist-patrol',
    string
>;
export const activityNames = { ...nightGames, hearts: 'Hearts' };
export type NightGame = keyof typeof nightGames;

export const turnSeconds = 30;
export const timeExpired = 'Time expired';

export function clockLabel(game: string, seconds: number, placement: 'label' | 'invitation' | 'lobby' = 'label') {
    const perShot = game === 'battleship';
    const scoringReview = goGames.some(({ id }) => id === game);
    if (placement === 'invitation' && !perShot && !scoringReview) {
        return 'Each turn lasts ' + seconds + ' seconds, even if you disconnect.';
    }

    const label = seconds + (perShot ? ' seconds per shot' : ' seconds per turn') +
        (scoringReview ? ', paused during scoring review' : '');
    if (placement === 'label') {
        return label;
    }
    return label + (perShot ? '. Setup is untimed.' : '.') + ' The clock runs even if you disconnect.';
}

export function nightTitle(game: NightGame, host: string, settings?: Pick<NightTitle, 'timed' | 'secondGame'>) {
    const { timed, secondGame } = settings ?? {};
    if (secondGame) {
        return nightGames[game] + ' + ' + activityNames[secondGame] + ' · ' + host;
    }
    return nightGames[game] + (timed ? ' (' + turnSeconds + 's)' : '') + ' · ' + host;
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
        const timedPrefix = nightTitle(game, '', { timed: true });
        if (value.startsWith(timedPrefix) && value.length > timedPrefix.length) {
            return { game, host: value.slice(timedPrefix.length), timed: true };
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
    if (!isEventGame(first) || !isEventGame(second)) {
        return [];
    }
    if (first !== second) {
        return [first, second];
    }
    // A restarted referee can first see both courts on the same game. Only the
    // Table invitation then names the second choice. Room Events enforces the original pair.
    const opening = readNightTitle(title);
    if (
        opening && isEventGame(opening.secondGame) &&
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
    | { readonly game: NightGame; readonly match?: never; }
    | {
        [Game in keyof PublicPositions]: { readonly game: Game; readonly match: Match<PublicPositions[Game]>; };
    }[keyof PublicPositions]
    | { readonly game: 'lantern-case'; readonly match: Match<LanternCase.View<Seat>>; }
    | { readonly game: 'word-ferries'; readonly match: Match<WordFerries.View<Seat>>; }
    | { readonly game: 'waypoints'; readonly match: Match<Waypoints.View<Seat>>; }
    | { readonly game: 'festival-faces'; readonly match: Match<FestivalFaces.View<Seat>>; }
    | { readonly game: 'mist-patrol'; readonly match: Match<MistPatrol.View>; }
    | { readonly game: 'signal-runs'; readonly match: Match<SignalRuns.View<Seat>>; }
    | { readonly game: 'dominoes'; readonly match: Match<Dominoes.View | Dominoes.PublicView>; }
    | { readonly game: 'battleship'; readonly match: Match<View | Omit<View, 'fleet'>>; };

export type RoundView = RoundState & VisibleMatch;
