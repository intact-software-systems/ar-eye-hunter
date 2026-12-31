export type Seat = 0 | 1 | 2 | 3;
export const seats = [0, 1, 2, 3] as const;

export const seatNames = ['South', 'West', 'North', 'East'] as const;

export function isSeat(value: unknown): value is Seat {
    return typeof value === 'number' && seats.some((seat) => seat === value);
}

export function isScore(value: unknown): value is readonly number[] {
    return Array.isArray(value) && value.length === 4 && value.every((n) => Number.isSafeInteger(n) && n >= 0);
}
