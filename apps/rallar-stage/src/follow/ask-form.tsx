import type { SubmitEvent } from 'react';

import { resolveReceipt, type Question } from '../audience/guest-message.ts';
import { QUESTION_MAX_LENGTH, type QuestionsScene } from '../show/scene.ts';

interface AskFormProps {
    readonly scene: QuestionsScene;
    /** This guest's last question. */
    readonly asked: Question | undefined;
    readonly isHostInReach: boolean;
    ask(text: string): void;
}

/** One question at a time: the form comes back once the host has shown or removed the last one. */
export function AskForm({ scene, asked, isHostInReach, ask }: AskFormProps) {
    const receipt = asked && resolveReceipt(asked, scene);
    return (
        <section className="centre ask">
            {scene.shown && (
                <div aria-live="polite">
                    <p>{scene.shown.askedBy} asks</p>
                    <p className="line">{scene.shown.text}</p>
                </div>
            )}
            {asked && (receipt === 'has' || receipt === 'missing')
                ? (
                    <div role="status">
                        <h2>{toAskedTitle(receipt, isHostInReach)}</h2>
                        <p>“{asked.text}”</p>
                    </div>
                )
                : <QuestionField ask={ask} />}
        </section>
    );
}

function toAskedTitle(receipt: 'has' | 'missing', isHostInReach: boolean): string {
    if (receipt === 'has') {
        return 'The host has your question';
    }
    return isHostInReach
        ? 'Sending your question…'
        : 'This phone keeps your question and sends it as soon as the host is in reach';
}

function QuestionField({ ask }: Pick<AskFormProps, 'ask'>) {
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const text = String(new FormData(event.currentTarget).get('question')).trim();
        if (text) {
            ask(text);
        }
    };
    return (
        <form onSubmit={submit}>
            <label htmlFor="question">Your question to the host</label>
            <input id="question" name="question" maxLength={QUESTION_MAX_LENGTH} autoComplete="off" required />
            <p>Only the host sees it, until the host puts it on the big screen with your name.</p>
            <button type="submit">Send the question</button>
        </form>
    );
}
