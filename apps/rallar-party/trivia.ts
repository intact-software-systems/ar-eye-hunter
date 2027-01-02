export const questionCount = 5;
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

/** By seat, in the order of the alphabet, so players with the same points stay in seat order. */
export const playerNames = ['Atlas', 'Comet', 'Nova', 'Orbit', 'Solis', 'Vega'] as const;
