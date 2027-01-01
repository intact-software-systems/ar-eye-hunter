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
    const waiting = hosted.questions.filter(({ isWaiting }) => isWaiting);
    return (
        <>
            <h2>Questions from the audience</h2>
            <div className="actions">
                {isOpen
                    ? (
                        <>
                            {scene.shown && (
                                <button
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() => stage.update(openQuestions)}
                                >
                                    Take it off the screen
                                </button>
                            )}
                            <button
                                type="button"
                                className="quiet"
                                disabled={isDisabled}
                                onClick={() => stage.update((show) => toScene(show, { kind: 'line', line: '' }))}
                            >
                                Close questions
                            </button>
                        </>
                    )
                    : (
                        <button
                            type="button"
                            disabled={isDisabled || isVoting}
                            onClick={() => stage.update(openQuestions)}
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
                        stage={stage}
                        received={received}
                        canShow={!isDisabled && !isVoting}
                    />
                ))}
            </ul>
        </>
    );
}

interface WaitingQuestionProps {
    readonly stage: HostStage;
    readonly received: ReceivedQuestion;
    readonly canShow: boolean;
}

function WaitingQuestion({ stage, received: { name, question }, canShow }: WaitingQuestionProps) {
    return (
        <li>
            <p>
                <strong>{name}:</strong> {question.text}
            </p>
            <button
                type="button"
                aria-label={`Show the question from ${name}`}
                disabled={!canShow}
                onClick={() => stage.update((show) => showQuestion(show, question.id))}
            >
                Show
            </button>
            <button
                type="button"
                className="quiet"
                aria-label={`Remove the question from ${name}`}
                onClick={() => stage.update((show) => removeQuestion(show, question.id))}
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
