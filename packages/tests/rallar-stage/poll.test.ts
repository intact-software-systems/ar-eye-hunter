import { describe, expect, it } from 'vitest';

import type { Vote } from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import { startHostedShow, toScene, type HostedShow } from '../../../apps/rallar-stage/src/host/hosted-show.ts';
import { openPoll, receiveVote, showResult } from '../../../apps/rallar-stage/src/host/poll/poll.ts';
import { startShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const draft = { question: 'Farthest north?', choices: ['Oslo', 'Helsinki'], rightChoice: 1 };
const open = openPoll(startHostedShow(startShow('Friday quiz', 'a'.repeat(64))), draft);
const toVote = (order: number, choice: number, pollId = 2): Vote => ({
    kind: 'vote',
    id: `vote-${order}-${choice}`,
    order,
    pollId,
    choice
});
const readTotals = (hosted: HostedShow) => showResult(hosted).show.scene;

describe('a vote', () => {
    it('opens with the next revision and keeps the right answer with the host', () => {
        expect(open.show).toMatchObject({ revision: 2, scene: { kind: 'poll', pollId: 2, receivedIds: [] } });
        expect(open.rightChoice).toBe(1);
        expect(JSON.stringify(open.show)).not.toContain('rightChoice');
    });

    it('tells everyone that a vote is in, and not which one it is', () => {
        const voted = receiveVote(open, 'maja', toVote(1, 1));
        expect(voted.show).toEqual({
            ...open.show,
            revision: 3,
            scene: { ...open.show.scene, receivedIds: ['vote-1-1'] }
        });
    });

    it('counts the last choice of each guest once', () => {
        const voted = [
            ['maja', toVote(1, 0)],
            ['jonas', toVote(1, 0)],
            ['maja', toVote(2, 1)],
            ['maja', toVote(2, 1)]
        ].reduce((hosted, [guest, vote]) => receiveVote(hosted, guest as string, vote as Vote), open);
        expect(voted.show.scene).toMatchObject({ receivedIds: ['vote-1-0', 'vote-2-1'] });
        expect(readTotals(voted)).toMatchObject({ kind: 'result', totals: [1, 1], rightChoice: 1, receivedIds: ['vote-1-0', 'vote-2-1'] });
    });

    it('stays when a repeated or an older one comes late', () => {
        const voted = receiveVote(open, 'maja', toVote(5, 1));
        expect(receiveVote(voted, 'maja', toVote(5, 1))).toBe(voted);
        expect(receiveVote(voted, 'maja', toVote(4, 0))).toBe(voted);
    });

    it('does not count for another question, for no answer there is, or after the result', () => {
        expect(receiveVote(open, 'maja', toVote(1, 1, 1))).toBe(open);
        expect(receiveVote(open, 'maja', toVote(1, 2))).toBe(open);
        const closed = showResult(open);
        expect(receiveVote(closed, 'maja', toVote(1, 1))).toBe(closed);
    });

    it('starts from nothing with the next question', () => {
        const next = openPoll(receiveVote(open, 'maja', toVote(1, 1)), { ...draft, rightChoice: null });
        expect(next).toMatchObject({ votes: [], rightChoice: null, show: { scene: { pollId: 4, receivedIds: [] } } });
        expect(receiveVote(next, 'maja', toVote(2, 1))).toBe(next);
        expect(readTotals(next)).toMatchObject({ totals: [0, 0], rightChoice: null });
    });

    it('has no result when another scene took its place', () => {
        const line = toScene(open, { kind: 'line', line: 'Break' });
        expect(showResult(line)).toBe(line);
        expect(line).toMatchObject({ votes: [], rightChoice: null });
    });
});
