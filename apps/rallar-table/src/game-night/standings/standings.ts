export interface EveningStandings {
    readonly people: readonly Standing[];
    readonly computer: readonly Standing[];
}

export interface Standing {
    readonly player: string;
    readonly wins: number;
    readonly draws: number;
    readonly losses: number;
}
