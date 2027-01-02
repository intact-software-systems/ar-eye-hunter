import type { ApiJsonValue } from '../../packages/shared/api/api-json-value.ts';

import { tableGames } from './public-description.ts';

type TableGame = typeof tableGames[number]['id'];

const dice = 'It rolls dice, and the moves of the players cannot say what the dice show.';
const deal = 'It shuffles and deals values that the other player may not see.';

/**
 * The games that the standalone Game Night leaves out. It has no game server: both pages replay the moves from the
 * room's move list, which every player can read and which rolls no dice. A game that needs more waits here.
 */
export const gamesBeyondReplay = {
    backgammon: dice,
    ludo: dice,
    stigespill: dice,
    'stigespill-tactical': dice,
    sugoroku: dice,
    dominoes: deal,
    'festival-faces': deal,
    'lantern-case': deal,
    'signal-runs': deal,
    waypoints: deal,
    'word-ferries': deal,
    battleship: 'Each player places a fleet that the other may not see.',
    'mist-patrol': 'Each player moves patrols that the other may not see.'
} as const satisfies Partial<Record<TableGame, string>>;

export type ReplayedGame = Exclude<TableGame, keyof typeof gamesBeyondReplay>;

/** The games of the standalone Game Night, in the order of `tableGames`. */
export const replayedGames = tableGames.filter(({ id }) => !(id in gamesBeyondReplay)) as readonly Extract<
    typeof tableGames[number],
    { readonly id: ReplayedGame; }
>[];

export function isReplayedGame(activity: ApiJsonValue | undefined): activity is ReplayedGame {
    return replayedGames.some(({ id }) => id === activity);
}

/** Names the rules that both pages replay. The event policy and the move list must agree on it. */
export function toTableRulesId({ id, version }: { readonly id: string; readonly version: number; }) {
    return id + '.v' + version;
}

/** Where Table opens a seat of the standalone Game Night. */
export function toTableCourtPath(game: ReplayedGame) {
    return game === 'checkers' ? '/checkers-court' : '/table-court/' + game;
}
