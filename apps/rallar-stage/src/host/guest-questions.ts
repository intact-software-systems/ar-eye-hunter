import type { Question } from '../audience/guest-message.ts';
import type { QuestionsScene } from '../show/scene.ts';
import { toNextShow } from '../show/show-state.ts';
import { toScene, type HostedShow, type ReceivedQuestion } from './hosted-show.ts';

/** Questions that waited from an earlier time are still there. */
export function openQuestions(hosted: HostedShow): HostedShow {
    return toQuestionsScene(hosted, null);
}

/**
 * A guest has one question at the host at a time, so no phone can fill the host's page. Returns the same show when the
 * question is not taken.
 */
export function receiveQuestion(
    hosted: HostedShow,
    guest: Pick<ReceivedQuestion, 'principalId' | 'name'>,
    question: Question
): HostedShow {
    const { scene } = hosted.show;
    const earlier = hosted.questions.find(({ principalId }) => principalId === guest.principalId);
    const others = hosted.questions.filter((received) => received !== earlier);
    // Every phone can read the ids, so one could send its question under another guest's.
    const isTaken = others.some((received) => received.question.id === question.id);
    if (
        scene.kind !== 'questions' || isTaken || earlier?.isWaiting ||
        (earlier && earlier.question.order >= question.order)
    ) {
        return hosted;
    }
    const questions = [
        ...others,
        { principalId: guest.principalId, name: guest.name, question, isWaiting: true }
    ];
    return toQuestionsScene({ ...hosted, questions }, scene.shown);
}

export function showQuestion(hosted: HostedShow, questionId: string): HostedShow {
    const received = hosted.questions.find(({ question, isWaiting }) => isWaiting && question.id === questionId);
    return received
        ? toQuestionsScene(toDone(hosted, questionId), { text: received.question.text, askedBy: received.name })
        : hosted;
}

/** Raises the revision in every scene, so that an older copy in another tab never brings the question back. */
export function removeQuestion(hosted: HostedShow, questionId: string): HostedShow {
    const { scene } = hosted.show;
    const removed = toDone(hosted, questionId);
    return scene.kind === 'questions'
        ? toQuestionsScene(removed, scene.shown)
        : { ...removed, show: toNextShow(removed.show, {}) };
}

export function toDone(hosted: HostedShow, questionId: string): HostedShow {
    return {
        ...hosted,
        questions: hosted.questions.map((received) =>
            received.question.id === questionId ? { ...received, isWaiting: false } : received
        )
    };
}

function toQuestionsScene(hosted: HostedShow, shown: QuestionsScene['shown']): HostedShow {
    const toIds = (isWaiting: boolean) =>
        hosted.questions.filter((received) => received.isWaiting === isWaiting).map(({ question }) => question.id);
    return toScene(hosted, { kind: 'questions', shown, waitingIds: toIds(true), doneIds: toIds(false) });
}
