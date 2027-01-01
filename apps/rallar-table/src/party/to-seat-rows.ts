import type { Seat } from '../table-match.ts';

export function toSeatRows<T>(values: readonly T[], orientation: Seat | undefined) {
    const rows = Array.from(values.entries());
    return orientation === 1 && rows.length === 2 ? rows.reverse() : rows;
}
