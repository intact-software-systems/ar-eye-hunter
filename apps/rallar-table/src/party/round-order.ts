export interface RoundOrder<S extends number> {
    readonly side: S;
    readonly round: number;
}

// Each seat acts once. Rotate the opener one seat forward after every complete round.
export function nextOrder<S extends number>(seats: readonly S[], side: S, round: number): RoundOrder<S> {
    const next = (side + 1) % seats.length;
    return next === (round - 1) % seats.length
        ? { side: seats[round % seats.length], round: round + 1 }
        : { side: seats[next], round };
}
