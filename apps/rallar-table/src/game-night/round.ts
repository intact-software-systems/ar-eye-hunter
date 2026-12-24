import type { View } from '../battleship/battleship.ts';
import type * as Checkers from '../checkers/checkers.ts';
import type * as FourInARow from '../four-in-a-row/four-in-a-row.ts';
import type * as Hex from '../hex/hex.ts';
import type * as Reversi from '../reversi/reversi.ts';
import type { Match, Seat } from '../table-match.ts';

export interface PublicPositions {
    readonly checkers: Checkers.Position;
    readonly hex: Hex.Position;
    readonly reversi: Reversi.Position;
    readonly 'four-in-a-row': FourInARow.Position;
}

export const nightGames = {
    checkers: 'Checkers',
    battleship: 'Battleship',
    hex: 'Hex',
    reversi: 'Reversi',
    'four-in-a-row': 'Four in a Row'
} satisfies Record<keyof PublicPositions | 'battleship', string>;
export type NightGame = keyof typeof nightGames;

export function isNightGame(value: unknown): value is NightGame {
    return typeof value === 'string' && Object.hasOwn(nightGames, value);
}

export function nightTitle(game: NightGame, host: string) {
    return nightGames[game] + ' · ' + host;
}

export interface NightTitle {
    readonly game: NightGame;
    readonly host: string;
}

export function readNightTitle(value: string): NightTitle | undefined {
    for (const game of Object.keys(nightGames)) {
        if (!isNightGame(game)) {
            continue;
        }
        const prefix = nightTitle(game, '');
        if (value.startsWith(prefix) && value.length > prefix.length) {
            return { game, host: value.slice(prefix.length) };
        }
    }
    return undefined;
}

interface RoundState {
    readonly seat: Seat | null;
    readonly ready: number;
    readonly paused: boolean;
    readonly interrupted: boolean;
}

export type RoundView =
    & RoundState
    & (
        | {
            [Game in keyof PublicPositions]: { readonly game: Game; readonly match?: Match<PublicPositions[Game]>; };
        }[keyof PublicPositions]
        | { readonly game: 'battleship'; readonly match?: Match<View | Omit<View, 'fleet'>>; }
    );
