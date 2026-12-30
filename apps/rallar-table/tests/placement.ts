import { Either } from '@shared/resilience/Either.ts';

import type { TableRules, TurnState } from '../src/table-match.ts';

export interface Placement extends TurnState {
    readonly marks: readonly number[];
}

export const placement: TableRules<Placement, number> = {
    id: 'placement',
    version: 1,
    initial: () => ({ side: 0, marks: [] }),
    describe: String,
    apply: (position, cell) =>
        position.marks.includes(cell)
            ? Either.ofLeft('Occupied')
            : Either.ofRight({ side: position.side === 0 ? 1 : 0, marks: [...position.marks, cell] })
};

export function isCell(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function isPlacement(value: unknown): value is Placement {
    if (typeof value !== 'object' || value === null || !('side' in value) || !('marks' in value)) {
        return false;
    }
    return (value.side === 0 || value.side === 1) && Array.isArray(value.marks) && value.marks.every(isCell);
}
