export function resolveLeader<S extends number>(seats: readonly S[], scores: readonly number[]): S | 'draw' {
    const highest = Math.max(...scores);
    const leaders = seats.filter((seat) => scores[seat] === highest);
    return leaders.length === 1 ? leaders[0] : 'draw';
}
