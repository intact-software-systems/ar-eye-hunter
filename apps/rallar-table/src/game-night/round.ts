import type { Position } from '../checkers/checkers.ts';
import type { Match, Seat } from '../table-match.ts';

export interface RoundView {
    readonly seat: Seat | null;
    readonly ready: number;
    readonly paused: boolean;
    readonly interrupted: boolean;
    readonly match?: Match<Position>;
}
