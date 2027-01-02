import { useRef } from 'react';

import { isTakenUp, type Scene } from '../show/scene.ts';
import { openQuestions, removeQuestion, showQuestion } from './guest-questions.ts';
import { inviteGuest, toInvitableGuests } from './guest-turn.ts';
import type { HostStage } from './host-stage.ts';
import { toScene, type HostedShow, type PresentGuest, type ReceivedQuestion } from './hosted-show.ts';

interface QuestionDeskProps {
    readonly stage: HostStage;
    readonly hosted: HostedShow;
    readonly present: readonly PresentGuest[] | undefined;
    readonly isDisabled: boolean;
}

/** The questions that only the host sees, until the host puts one on the big screen. */
export function QuestionDesk({ stage, hosted, present, isDisabled }: QuestionDeskProps) {
    const { scene } = hosted.show;
    const canStep = !isDisabled && !isTakenUp(scene);
    const title = useRef<HTMLHeadingElement>(null);
    // Each step takes its own button away, so the focus goes to what stays.
    const step = (change: (hosted: HostedShow) => HostedShow) => {
        title.current?.focus();
        stage.update(change);
    };
    const guests = toInvitableGuests(hosted, present);
    const waiting = hosted.questions.filter(({ isWaiting }) => isWaiting);
    return (
        <>
            <h2 ref={title} tabIndex={-1}>Questions from the audience</h2>
            <QuestionSteps scene={scene} isDisabled={!canStep} step={step} />
            {waiting.length === 0 && <p>{toEmptyText(scene)}</p>}
            <ul className="questions" aria-label="Questions that wait">
                {waiting.map((received) => (
                    <WaitingQuestion
                        key={received.question.id}
                        step={step}
                        received={received}
                        canShow={canStep}
                        asker={guests.find(({ principalId }) => principalId === received.principalId)}
                    />
                ))}
            </ul>
        </>
    );
}

interface QuestionStepsProps {
    readonly scene: Scene;
    readonly isDisabled: boolean;
    step(change: (hosted: HostedShow) => HostedShow): void;
}

function QuestionSteps({ scene, isDisabled, step }: QuestionStepsProps) {
    if (scene.kind !== 'questions') {
        return (
            <div className="actions">
                <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => step(openQuestions)}
                >
                    Take questions
                </button>
            </div>
        );
    }
    return (
        <div className="actions">
            {scene.shown && (
                <button type="button" disabled={isDisabled} onClick={() => step(openQuestions)}>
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
        </div>
    );
}

interface WaitingQuestionProps {
    readonly received: ReceivedQuestion;
    readonly canShow: boolean;
    /** Undefined while the guest is not in the room. */
    readonly asker: PresentGuest | undefined;
    step(change: (hosted: HostedShow) => HostedShow): void;
}

function WaitingQuestion({ step, received: { name, question }, canShow, asker }: WaitingQuestionProps) {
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
                aria-label={`Invite ${name} up`}
                disabled={!canShow || !asker}
                onClick={() => asker && step((show) => inviteGuest(show, asker))}
            >
                Invite up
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

function toEmptyText(scene: Scene): string {
    switch (scene.kind) {
        case 'questions':
            return 'None yet. Each guest can send one at a time.';
        case 'poll':
            return 'You can take questions after the vote.';
        case 'guest':
            return 'You can take questions once you have the stage back.';
        default:
            return 'Guests can ask once you take questions.';
    }
}
