import { seats, type Seat } from './hearts-rules.ts';

export interface HeartsScores {
    readonly hand: readonly number[];
    readonly total: readonly number[];
    readonly winner: Seat | undefined;
}

export function computeScores(penalties: readonly number[], previous: readonly number[]): HeartsScores {
    const shooter = penalties.indexOf(26);
    const hand = shooter === -1 ? penalties : seats.map((seat) => seat === shooter ? 0 : 26);
    const total = seats.map((seat) => previous[seat] + hand[seat]);
    const lowest = Math.min(...total);
    const leaders = seats.filter((seat) => total[seat] === lowest);
    const winner = Math.max(...total) >= 100 && leaders.length === 1 ? leaders[0] : undefined;
    return { hand, total, winner };
}
