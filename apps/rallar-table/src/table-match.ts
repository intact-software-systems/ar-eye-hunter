import type { Either } from '@shared/resilience/Either.ts';

export type Seat = 0 | 1;
export interface Outcome {
    readonly winner: Seat | 'draw';
    readonly reason: string;
}
export interface TurnState {
    readonly side: Seat;
    readonly result?: Outcome;
}
export interface TableRules<P extends TurnState, A> {
    readonly id: string;
    readonly version: number;
    initial(): P;
    apply(position: P, action: A): Either<string, P>;
    describe(action: A, before: P): string;
}
export interface Match<P extends TurnState> {
    readonly id: string;
    readonly position: P;
    readonly history: readonly string[];
    readonly revision: number;
    readonly result?: Outcome;
}
export interface Turn<A> {
    readonly id: string;
    readonly revision: number;
    readonly seat: Seat;
    readonly action: A;
}
export function createMatch<P extends TurnState, A>(rules: TableRules<P, A>, id: string): Match<P> {
    const position = rules.initial();
    return { id, position, history: [], revision: 0, result: position.result };
}
export function playTurn<P extends TurnState, A>(rules: TableRules<P, A>, match: Match<P>, turn: Turn<A>): Match<P> {
    if (match.result || match.id !== turn.id || match.revision !== turn.revision || match.position.side !== turn.seat) {
        return match;
    }
    const position = rules.apply(match.position, turn.action).right;
    if (!position) {
        return match;
    }
    return {
        ...match,
        position,
        history: [...match.history, rules.describe(turn.action, match.position)],
        revision: match.revision + 1,
        result: position.result
    };
}
export const resignationReason = 'Resignation';
export function resign<P extends TurnState>(match: Match<P>, seat: Seat): Match<P> {
    if (match.result) {
        return match;
    }
    return {
        ...match,
        revision: match.revision + 1,
        result: { winner: seat === 0 ? 1 : 0, reason: resignationReason }
    };
}

export interface BoardProps<P extends TurnState, A> {
    readonly position: P;
    readonly seat: Seat;
    readonly disabled: boolean;
    readonly ended: boolean;
    readonly onTurn: (action: A) => void;
}
