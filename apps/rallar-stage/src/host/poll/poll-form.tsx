import { useState, type SubmitEvent } from 'react';

import { CHOICE_LIMITS, CHOICE_MAX_LENGTH, POLL_QUESTION_MAX_LENGTH } from '../../show/scene.ts';
import type { PollDraft } from './poll.ts';
import { toPollDraft } from './to-poll-draft.ts';

const FIELDS = Array.from({ length: CHOICE_LIMITS.most }, (_, field) => field);
const FAILURES = {
    'too-few': 'Write a question and at least two answers.',
    'empty-right': 'The answer you marked as right is empty.'
} as const;

interface PollFormProps {
    readonly isDisabled: boolean;
    openPoll(draft: PollDraft): void;
}

export function PollForm({ openPoll, isDisabled }: PollFormProps) {
    const [failure, setFailure] = useState<keyof typeof FAILURES | null>(null);

    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const right = String(fields.get('right'));
        const draft = toPollDraft({
            question: String(fields.get('question')),
            answers: fields.getAll('answer').map(String),
            rightField: right === '' ? null : Number(right)
        });
        if (typeof draft === 'string') {
            setFailure(draft);
            return;
        }
        setFailure(null);
        event.currentTarget.reset();
        openPoll(draft);
    };

    return (
        <form onSubmit={submit}>
            <label htmlFor="poll-question">Question</label>
            <input
                id="poll-question"
                name="question"
                maxLength={POLL_QUESTION_MAX_LENGTH}
                autoComplete="off"
                required
            />
            <div className="answers">
                {FIELDS.map((field) => (
                    <div key={field}>
                        <label htmlFor={`answer-${field}`}>Answer {field + 1}</label>
                        <input
                            id={`answer-${field}`}
                            name="answer"
                            maxLength={CHOICE_MAX_LENGTH}
                            autoComplete="off"
                            required={field < CHOICE_LIMITS.fewest}
                        />
                    </div>
                ))}
            </div>
            <div className="actions">
                <label htmlFor="right-answer">Right answer</label>
                <select id="right-answer" name="right">
                    <option value="">None</option>
                    {FIELDS.map((field) => <option key={field} value={field}>Answer {field + 1}</option>)}
                </select>
                <button type="submit" disabled={isDisabled}>Start the vote</button>
            </div>
            {failure && <p className="failure" role="alert">{FAILURES[failure]}</p>}
        </form>
    );
}
