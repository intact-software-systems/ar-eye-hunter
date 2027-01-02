import { seats, type Seat } from '../card-seats.ts';
import {
    computePenalty,
    resolveTrickWinner,
    type Play,
    type TrickState
} from './hearts-rules.ts';

export interface HeartsTable extends TrickState {
    readonly turn: Seat | undefined;
    readonly direction: 'left' | 'right' | 'across' | 'hold';
    readonly lastTrick: readonly Play[];
    readonly penalties: readonly number[];
}

const directions = ['left', 'right', 'across', 'hold'] as const;
/** How many seats further a pass goes. */
export const passOffsets = { left: 1, right: 3, across: 2 } as const;

/** The table of a hand, counted from one, before its first card. Nobody has the turn yet. */
export function createHeartsTable(handNumber: number): HeartsTable {
    return {
        turn: undefined,
        direction: directions[(handNumber - 1) % 4],
        trick: [],
        lastTrick: [],
        tricksPlayed: 0,
        heartsBroken: false,
        penalties: [0, 0, 0, 0]
    };
}

export function computeTable(table: HeartsTable, play: Play): HeartsTable {
    const trick = [...table.trick, play];
    const heartsBroken = table.heartsBroken || play.card.startsWith('♥');
    if (trick.length < 4) {
        return { ...table, trick, heartsBroken, turn: seats[(play.seat + 1) % 4] };
    }
    const winner = resolveTrickWinner(trick);
    const penalty = trick.reduce((sum, play) => sum + computePenalty(play.card), 0);
    const tricksPlayed = table.tricksPlayed + 1;
    return {
        ...table,
        trick: [],
        lastTrick: trick,
        tricksPlayed,
        heartsBroken,
        turn: tricksPlayed === 13 ? undefined : winner,
        penalties: table.penalties.with(winner, table.penalties[winner] + penalty)
    };
}
