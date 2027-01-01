import { CHOICE_LIMITS } from '../../show/scene.ts';
import type { PollDraft } from './poll.ts';

interface PollFields {
    readonly question: string;
    /** As many as the form has fields; some can be empty. */
    readonly answers: readonly string[];
    /** The position of the field the host marked as right. */
    readonly rightField: number | null;
}

/** Leaves out the empty fields; answers what is missing when the fields make no vote. */
export function toPollDraft({ question, answers, rightField }: PollFields): PollDraft | 'too-few' | 'empty-right' {
    const filled = answers.map((text, field) => ({ text: text.trim(), field })).filter(({ text }) => text !== '');
    if (question.trim() === '' || filled.length < CHOICE_LIMITS.fewest) {
        return 'too-few';
    }
    const rightChoice = rightField === null ? null : filled.findIndex(({ field }) => field === rightField);
    return rightChoice === -1
        ? 'empty-right'
        : { question: question.trim(), choices: filled.map(({ text }) => text), rightChoice };
}
