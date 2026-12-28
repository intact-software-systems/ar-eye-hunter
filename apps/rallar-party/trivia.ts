export const letters = ['A', 'B', 'C', 'D'] as const;
export type Letter = typeof letters[number];

export interface TriviaQuestion {
    readonly prompt: string;
    readonly choices: Readonly<Record<Letter, string>>;
}

export interface TriviaReveal {
    readonly correct: Letter;
    readonly explanation: string;
}

export interface TriviaStanding {
    readonly alias: string;
    readonly points: number;
    readonly rank: number;
}
