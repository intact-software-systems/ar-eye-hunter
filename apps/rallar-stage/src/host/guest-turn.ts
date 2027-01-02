import { SCREEN_NAME } from '../audience/resolve-guest-sender.ts';
import { toShowWithLine, type GuestLine } from '../show/guest-line.ts';
import { toNextShow } from '../show/show-state.ts';
import { openQuestions, toDone } from './guest-questions.ts';
import { toScene, type HostedShow, type PresentGuest } from './hosted-show.ts';

/**
 * The big screen is in the room too, and only its name tells. A guest can have that name as well, and is known as one
 * after a question, because the big screen asks nothing.
 */
export function toInvitableGuests(
    { questions }: HostedShow,
    present: readonly PresentGuest[] | undefined
): readonly PresentGuest[] {
    return (present ?? []).filter((guest) =>
        guest.name !== SCREEN_NAME || questions.some(({ principalId }) => principalId === guest.principalId)
    );
}

/** The guest asks on stage now, so a question of this guest waits no longer. */
export function inviteGuest(
    hosted: HostedShow,
    { principalId, name }: Pick<PresentGuest, 'principalId' | 'name'>
): HostedShow {
    const asked = hosted.questions.find((received) => received.principalId === principalId);
    const turnId = hosted.show.revision + 1;
    return {
        ...toScene(asked ? toDone(hosted, asked.question.id) : hosted, {
            kind: 'guest',
            turnId,
            principalId,
            name,
            line: null
        }),
        isBetweenQuestions: hosted.show.scene.kind === 'questions'
    };
}

/** The host's page keeps the line for everyone who did not get it from the guest. */
export function receiveLine(hosted: HostedShow, line: GuestLine): HostedShow {
    return { ...hosted, show: toNextShow(toShowWithLine(hosted.show, line), {}) };
}

/** The turn ends with its scene, for every page that gets the next state. */
export function takeStageBack(hosted: HostedShow): HostedShow {
    return hosted.isBetweenQuestions ? openQuestions(hosted) : toScene(hosted, { kind: 'line', line: '' });
}
