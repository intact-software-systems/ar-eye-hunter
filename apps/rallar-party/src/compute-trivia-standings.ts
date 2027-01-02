import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import type { RallarMatchStanding } from '@shared/rallar-match/types.ts';

import type { Letter, TriviaStanding } from '../trivia.ts';
import type { PackEntry } from './trivia-pack.ts';

interface TriviaStandings {
    readonly ranked: readonly RallarMatchStanding[];
    readonly standings: readonly TriviaStanding[];
}

interface PlayerAnswers {
    /** Unique display alias cleared for this audience. */
    readonly alias: string;
    readonly answers: Readonly<Partial<Record<number, Letter | null>>>;
}

export function computeTriviaStandings(
    closedQuestions: readonly PackEntry[],
    players: readonly PlayerAnswers[]
): TriviaStandings {
    const rows = players.map(({ alias, answers }) => {
        const points = closedQuestions.filter(({ reveal }, index) => answers[index] === reveal.correct).length;
        return { participantId: alias, sessionIds: [], metrics: { points } };
    });
    const ranked = deriveRallarMatchStandings({ rows });
    const standings = ranked.map(({ participantId, rank, metrics }) => ({
        alias: participantId,
        rank,
        points: metrics.points
    }));
    return { ranked, standings };
}
