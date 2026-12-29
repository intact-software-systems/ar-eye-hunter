import type { View } from '../battleship/battleship.ts';
import type * as Checkers from '../checkers/checkers.ts';
import type * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import { checkersGame, hexGame } from '../games.ts';
import type * as Hex from '../hex/hex.ts';
import type * as Reversi from '../reversi/reversi.ts';
import type { Match, Seat } from '../table-match.ts';
import { courtGames } from './table-layout.ts';

export interface PublicPositions {
    readonly checkers: Checkers.Position;
    readonly hex: Hex.Position;
    readonly reversi: Reversi.Position;
    readonly 'four-in-a-row': FourInARow.Position;
}

export const nightGames = {
    [checkersGame.id]: 'Checkers',
    battleship: 'Battleship',
    [hexGame.id]: 'Hex',
    reversi: 'Reversi',
    'four-in-a-row': 'Four in a Row'
} satisfies Record<keyof PublicPositions | 'battleship', string>;
export const activityNames = { ...nightGames, hearts: 'Hearts' };
export type NightGame = keyof typeof nightGames;

export function isNightGame(value: unknown): value is NightGame {
    return typeof value === 'string' && Object.hasOwn(nightGames, value);
}

export const turnSeconds = 30;
export const timeExpired = 'Time expired';
export const timedGame = 'four-in-a-row';

export function nightTitle(game: NightGame, host: string, settings?: Pick<NightTitle, 'timed' | 'secondGame'>) {
    const { timed, secondGame } = settings ?? {};
    if (secondGame) {
        return nightGames[game] + ' + ' + activityNames[secondGame] + ' · ' + host;
    }
    return nightGames[game] + (timed && game === timedGame ? ' (' + turnSeconds + 's)' : '') + ' · ' + host;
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
        const secondGame = courtGames.find((other) => other !== game);
        const prefix = nightTitle(game, '', { timed: false, secondGame });
        if (value.startsWith(prefix) && value.length > prefix.length) {
            return { game, secondGame, host: value.slice(prefix.length), timed: false };
        }
    }
    const timedPrefix = nightTitle(timedGame, '', { timed: true });
    if (value.startsWith(timedPrefix) && value.length > timedPrefix.length) {
        return { game: timedGame, host: value.slice(timedPrefix.length), timed: true };
    }
    for (const game of Object.keys(nightGames)) {
        if (!isNightGame(game)) {
            continue;
        }
        const prefix = nightTitle(game, '');
        if (value.startsWith(prefix) && value.length > prefix.length) {
            return { game, host: value.slice(prefix.length), timed: false };
        }
    }
    return undefined;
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
    | { readonly game: 'battleship'; readonly match?: Match<View | Omit<View, 'fleet'>>; };

export type RoundView = RoundState & VisibleMatch;
