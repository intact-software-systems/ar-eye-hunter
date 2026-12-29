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

export const triviaScope = { applicationId: 'rallar-party', workspaceId: 'default' };
export const capacity = 6;

export interface TriviaView {
    readonly host: boolean;
    readonly roster: readonly string[];
    readonly waiting?: true;
    readonly invitation?: { readonly matchId: string; readonly position: number; readonly ready: boolean; };
    readonly round: TriviaRoundView | null;
}

export interface TriviaRoundView {
    readonly matchId: string;
    readonly position: number;
    readonly ready: boolean;
    readonly canRematch: boolean;
    readonly alias: string;
    readonly question: TriviaQuestion;
    readonly opens: number;
    readonly closes: number;
    readonly answer: Letter | null;
    readonly reveal: TriviaReveal | null;
    readonly standings: readonly TriviaStanding[];
    readonly final: boolean;
}
