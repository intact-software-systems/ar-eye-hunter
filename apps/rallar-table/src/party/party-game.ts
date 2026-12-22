import type { ComponentType } from 'react';
import type { TableDecoder } from '../online/table-protocol.ts';

import type { BoardProps, Match, TableRules, TurnState } from '../table-match.ts';

export interface PartyGame<P extends TurnState<number>, A, V extends TurnState<number>> {
    readonly id: string;
    readonly version: number;
    readonly counts: readonly number[];
    colours(count: number): readonly string[];
    rules(count: number): TableRules<P, A>;
    view(position: P, seat: number): V;
    readonly isAction: TableDecoder<A>;
}

export interface PartyPresentation<P extends TurnState<number>, A, V extends TurnState<number>> {
    readonly definition: PartyGame<P, A, V>;
    readonly Board: ComponentType<BoardProps<V, A, number>>;
    readonly Help: ComponentType;
    readonly createWorker: () => Worker;
}

export interface PartyUpdate<V extends TurnState<number>> {
    readonly seat: number;
    readonly ready: number;
    readonly voted: boolean;
    readonly paused?: boolean;
    readonly principals?: readonly string[];
    readonly votes: number;
    readonly match?: Match<V>;
}
