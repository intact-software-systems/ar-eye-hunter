import { questionCount } from '../trivia.ts';
import type { TriviaMove, TriviaQuiz } from './replay-trivia.ts';
import type { DueMove } from './use-due-move.ts';

/** Six pages that send at the same instant would mostly get in each other's way, so each seat has its own turn. */
const lastNextTurnMs = 1_000;

interface DueTriviaMoveInput {
    readonly quiz: TriviaQuiz;
    readonly seat: number;
    /** What the player asked for since the question opened. */
    readonly asked: TriviaMove | null;
    /** Whether the question is closed, by its moves or by the clock. */
    readonly isClosed: boolean;
}

/**
 * The move that the page of this seat sends now, or null while the quiz needs none. The last question needs no player to
 * go on, so every page ends it when an answer stays away.
 */
export function computeDueTriviaMove({ quiz, seat, asked, isClosed }: DueTriviaMoveInput): DueMove | null {
    const { question: { position, opens, endsFrom, answers }, isOver } = quiz;
    if (isOver) {
        return null;
    }
    if (isClosed && position === questionCount) {
        return {
            move: { kind: 'next', question: position } satisfies TriviaMove,
            sendsAt: endsFrom + seat * lastNextTurnMs,
            landsAnywhere: false
        };
    }
    const isWanted = isClosed ? asked?.kind === 'next' : asked?.kind === 'answer' && answers[seat - 1] === null;
    // An answer counts wherever it lands. Of two votes to go on the list needs only one.
    return asked && isWanted ? { move: asked, sendsAt: opens, landsAnywhere: asked.kind === 'answer' } : null;
}
