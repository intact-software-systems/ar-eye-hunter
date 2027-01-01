import { useRef } from 'react';

import { openQuestions, removeQuestion, showQuestion } from './guest-questions.ts';
import type { HostStage } from './host-stage.ts';
import { toScene, type HostedShow, type ReceivedQuestion } from './hosted-show.ts';

interface QuestionDeskProps {
    readonly stage: HostStage;
    readonly hosted: HostedShow;
    readonly isDisabled: boolean;
}

/** The questions that only the host sees, until the host puts one on the big screen. */
export function QuestionDesk({ stage, hosted, isDisabled }: QuestionDeskProps) {
    const { scene } = hosted.show;
    const isOpen = scene.kind === 'questions';
    const isVoting = scene.kind === 'poll';
    const title = useRef<HTMLHeadingElement>(null);
    // Each step takes its own button away, so the focus goes to what stays.
    const step = (change: (hosted: HostedShow) => HostedShow) => {
        title.current?.focus();
        stage.update(change);
    };
    const waiting = hosted.questions.filter(({ isWaiting }) => isWaiting);
    return (
        <>
            <h2 ref={title} tabIndex={-1}>Questions from the audience</h2>
            <div className="actions">
                {isOpen
                    ? (
                        <>
                            {scene.shown && (
                                <button
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() => step(openQuestions)}
                                >
                                    Take it off the screen
                                </button>
                            )}
                            <button
                                type="button"
                                className="quiet"
                                disabled={isDisabled}
                                onClick={() => step((show) => toScene(show, { kind: 'line', line: '' }))}
                            >
                                Close questions
                            </button>
                        </>
                    )
                    : (
                        <button
                            type="button"
                            disabled={isDisabled || isVoting}
                            onClick={() => step(openQuestions)}
                        >
                            Take questions
                        </button>
                    )}
            </div>
            {waiting.length === 0 && <p>{toEmptyText(isOpen, isVoting)}</p>}
            <ul className="questions" aria-label="Questions that wait">
                {waiting.map((received) => (
                    <WaitingQuestion
                        key={received.question.id}
                        step={step}
                        received={received}
                        canShow={!isDisabled && !isVoting}
                    />
                ))}
            </ul>
        </>
    );
}

interface WaitingQuestionProps {
    readonly received: ReceivedQuestion;
    readonly canShow: boolean;
    step(change: (hosted: HostedShow) => HostedShow): void;
}

function WaitingQuestion({ step, received: { name, question }, canShow }: WaitingQuestionProps) {
    return (
        <li>
            <p>
                <strong>{name}:</strong> {question.text}
            </p>
            <button
                type="button"
                aria-label={`Show the question from ${name}`}
                disabled={!canShow}
                onClick={() => step((show) => showQuestion(show, question.id))}
            >
                Show
            </button>
            <button
                type="button"
                className="quiet"
                aria-label={`Remove the question from ${name}`}
                onClick={() => step((show) => removeQuestion(show, question.id))}
            >
                Remove
            </button>
        </li>
    );
}

function toEmptyText(isOpen: boolean, isVoting: boolean): string {
    if (isOpen) {
        return 'None yet. Each guest can send one at a time.';
    }
    return isVoting ? 'You can take questions after the vote.' : 'Guests can ask once you take questions.';
}
