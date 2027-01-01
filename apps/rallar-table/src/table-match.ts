import type { Either } from '@shared/resilience/Either.ts';

export type Seat = 0 | 1;
export interface Outcome<S extends number = Seat> {
    readonly winner: S | 'draw';
    readonly reason: string;
}
export interface TurnState<S extends number = Seat> {
    readonly side: S;
    readonly result?: Outcome<S>;
}
export interface TableRules<P extends TurnState<number>, A> {
    readonly id: string;
    readonly version: number;
    initial(): P;
    apply(position: P, action: A): Either<string, P>;
    describe(action: A, before: P, after?: P): string;
}
export interface Match<P extends TurnState<number>> {
    readonly id: string;
    readonly position: P;
    readonly history: readonly string[];
    readonly revision: number;
    readonly result?: Outcome<P['side']>;
}
export interface Turn<A, S extends number = Seat> {
    readonly id: string;
    readonly revision: number;
    readonly seat: S;
    readonly action: A;
}
export function createMatch<P extends TurnState<number>, A>(rules: TableRules<P, A>, id: string): Match<P> {
    const position = rules.initial();
    return { id, position, history: [], revision: 0, result: position.result };
}
export function playTurn<P extends TurnState<number>, A>(
    rules: TableRules<P, A>,
    match: Match<P>,
    turn: Turn<A, number>
): Match<P> {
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
        history: [...match.history, rules.describe(turn.action, match.position, position)],
        revision: match.revision + 1,
        result: position.result
    };
}
export function toResultLabel(result: Outcome<number>, seat: number | null) {
    return result.winner === 'draw' ? 'Draw' : result.winner === seat ? 'You won' : 'You lost';
}
export const resignationReason = 'Resignation';
export function resign<P extends TurnState<number>>(
    match: Match<P>,
    seat: number,
    players: number | readonly string[] = 2
): Match<P> {
    if (match.result) {
        return match;
    }
    const count = typeof players === 'number' ? players : players.length;
    const name = typeof players === 'number' ? 'Player ' + (seat + 1) : players[seat];
    return {
        ...match,
        revision: match.revision + 1,
        result: {
            winner: count > 2 ? 'draw' : seat === 0 ? 1 : 0,
            reason: count > 2 ? name + ' resigned. No winner.' : resignationReason
        }
    };
}

export interface BoardProps<P extends TurnState<number>, A, S extends number = Seat> {
    readonly position: P;
    readonly seat: S;
    readonly orientation?: Seat;
    readonly disabled: boolean;
    readonly ended: boolean;
    readonly onActionPending?: (pending: boolean) => void;
    readonly onTurn: (action: A) => void;
}
