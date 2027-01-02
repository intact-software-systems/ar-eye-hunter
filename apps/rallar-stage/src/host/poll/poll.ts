import type { Vote } from '../../audience/guest-message.ts';
import { toNextShow } from '../../show/show-state.ts';
import { toScene, type HostedShow } from '../hosted-show.ts';

export interface PollDraft {
    readonly question: string;
    readonly choices: readonly string[];
    readonly rightChoice: number | null;
}

export function openPoll(hosted: HostedShow, { question, choices, rightChoice }: PollDraft): HostedShow {
    const pollId = hosted.show.revision + 1;
    return { ...toScene(hosted, { kind: 'poll', pollId, question, choices, receivedIds: [] }), rightChoice };
}

/** One vote for each guest, the one the guest made last. Returns the same show when the vote changes nothing. */
export function receiveVote(hosted: HostedShow, principalId: string, vote: Vote): HostedShow {
    const { scene } = hosted.show;
    if (scene.kind !== 'poll' || scene.pollId !== vote.pollId || vote.choice >= scene.choices.length) {
        return hosted;
    }
    const earlier = hosted.votes.find((received) => received.principalId === principalId);
    if (earlier && earlier.vote.order >= vote.order) {
        return hosted;
    }
    const votes = [...hosted.votes.filter((received) => received !== earlier), { principalId, vote }];
    const receivedIds = votes.map((received) => received.vote.id);
    return { ...hosted, show: toNextShow(hosted.show, { scene: { ...scene, receivedIds } }), votes };
}

export function showResult(hosted: HostedShow): HostedShow {
    const { scene } = hosted.show;
    if (scene.kind !== 'poll') {
        return hosted;
    }
    const { pollId, question, choices, receivedIds } = scene;
    const totals = choices.map((_, choice) => hosted.votes.filter(({ vote }) => vote.choice === choice).length);
    const { rightChoice } = hosted;
    return toScene(hosted, { kind: 'result', pollId, question, choices, totals, rightChoice, receivedIds });
}
