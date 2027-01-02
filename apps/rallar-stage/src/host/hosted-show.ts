import type { Question, Vote } from '../audience/guest-message.ts';
import type { Scene } from '../show/scene.ts';
import { toNextShow, type ShowState } from '../show/show-state.ts';

export interface ReceivedVote {
    readonly principalId: string;
    readonly vote: Vote;
}

export interface ReceivedQuestion {
    readonly principalId: string;
    readonly name: string;
    readonly question: Question;
    /** False once the host showed or removed it. */
    readonly isWaiting: boolean;
}

/** A guest or the big screen, in the room now. */
export interface PresentGuest {
    readonly principalId: string;
    readonly name: string;
    /** This one has the right to send on the topic of the show. */
    readonly canSend: boolean;
}

/** The show that everyone follows, and beside it what only the host's page knows. */
export interface HostedShow {
    readonly show: ShowState;
    /** The position of the right answer of the open vote; null when the host marked none. */
    readonly rightChoice: number | null;
    /** Each guest's vote in the open vote. */
    readonly votes: readonly ReceivedVote[];
    /** Each guest's last question. */
    readonly questions: readonly ReceivedQuestion[];
    /** The guest on stage came up while the host took questions, and the host goes on with them afterwards. */
    readonly isBetweenQuestions: boolean;
}

export function startHostedShow(show: ShowState): HostedShow {
    return { show, rightChoice: null, votes: [], questions: [], isBetweenQuestions: false };
}

/** Ends an open vote or a guest's turn; the questions stay with the host. */
export function toScene(hosted: HostedShow, scene: Scene): HostedShow {
    return {
        ...hosted,
        show: toNextShow(hosted.show, { scene }),
        rightChoice: null,
        votes: [],
        isBetweenQuestions: false
    };
}
