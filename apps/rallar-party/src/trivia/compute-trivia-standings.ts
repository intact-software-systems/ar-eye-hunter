import type { Letter } from '../../trivia.ts';
import { computePlaces, type NamedSeat, type PlayerPlace } from '../compute-places.ts';
import type { PackEntry } from './trivia-pack.ts';

interface PlayerAnswers extends NamedSeat {
    readonly answers: Readonly<Partial<Record<number, Letter | null>>>;
}

export function computeTriviaStandings(
    closedQuestions: readonly PackEntry[],
    players: readonly PlayerAnswers[]
): readonly PlayerPlace[] {
    return computePlaces(
        players,
        players.map(({ answers }) =>
            closedQuestions.filter(({ reveal }, index) => answers[index] === reveal.correct).length
        )
    );
}
