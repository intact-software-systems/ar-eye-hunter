import type { View } from '../battleship/battleship.ts';
import type { Position } from '../checkers/checkers.ts';
import type { Match, Seat } from '../table-match.ts';

export const nightGames = { checkers: 'Checkers', battleship: 'Battleship' } as const;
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
        | { readonly game: 'checkers'; readonly match?: Match<Position>; }
        | { readonly game: 'battleship'; readonly match?: Match<View | Omit<View, 'fleet'>>; }
    );
