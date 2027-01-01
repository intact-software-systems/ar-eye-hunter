import type { SubmitEvent } from 'react';

import { resolveReceipt, type Question } from '../audience/guest-message.ts';
import { QUESTION_MAX_LENGTH, type QuestionsScene } from '../show/scene.ts';

interface AskFormProps {
    readonly scene: QuestionsScene;
    /** This guest's question until the host is done with it. */
    readonly asked: Question | undefined;
    readonly isHostInReach: boolean;
    /** What the guest has written but not sent. */
    readonly draft: string;
    write(draft: string): void;
    ask(text: string): void;
}

/** One question at a time: the form comes back once the host has shown or removed the last one. */
export function AskForm({ scene, asked, isHostInReach, draft, write, ask }: AskFormProps) {
    return (
        <section className="centre ask">
            {scene.shown && (
                <div aria-live="polite">
                    <p>{scene.shown.askedBy} asks</p>
                    <p className="line">{scene.shown.text}</p>
                </div>
            )}
            {asked
                ? (
                    <div role="status">
                        <h2>{toAskedTitle(resolveReceipt(asked, scene) === 'has', isHostInReach)}</h2>
                        <p>“{asked.text}”</p>
                    </div>
                )
                : <QuestionField draft={draft} write={write} ask={ask} />}
        </section>
    );
}

function toAskedTitle(isWithHost: boolean, isHostInReach: boolean): string {
    if (isWithHost) {
        return 'The host has your question';
    }
    return isHostInReach
        ? 'Sending your question… The host takes one from you at a time.'
        : 'This phone keeps your question and sends it as soon as the host is in reach';
}

function QuestionField({ draft, write, ask }: Pick<AskFormProps, 'draft' | 'write' | 'ask'>) {
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const text = draft.trim();
        if (text) {
            ask(text);
            write('');
        }
    };
    return (
        <form onSubmit={submit}>
            <label htmlFor="question">Your question to the host</label>
            <input
                id="question"
                value={draft}
                onChange={(event) => write(event.target.value)}
                maxLength={QUESTION_MAX_LENGTH}
                autoComplete="off"
                required
            />
            <p>Only the host sees it, until the host puts it on the big screen with your name.</p>
            <button type="submit">Send the question</button>
        </form>
    );
}
