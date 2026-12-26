export interface Draw {
    readonly matches: readonly DrawMatch[];
    readonly champion: number | null;
}

export interface DrawMatch {
    readonly slot: number;
    readonly round: 'Quarterfinal' | 'Semifinal' | 'Final';
    readonly sources: readonly [number, number] | null;
    readonly players: readonly [number | null, number | null];
    readonly attempt: number;
    readonly winner: number | null;
}
