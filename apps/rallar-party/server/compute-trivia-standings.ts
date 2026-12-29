import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';

import type { Letter } from '../trivia.ts';
import type { PackEntry } from './pilot-pack.ts';

interface PlayerAnswers {
    /** Unique display alias cleared for this audience. */
    readonly alias: string;
    readonly answers: Readonly<Partial<Record<number, Letter | null>>>;
}

export function computeTriviaStandings(
    closedQuestions: readonly PackEntry[],
    players: readonly PlayerAnswers[]
) {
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
