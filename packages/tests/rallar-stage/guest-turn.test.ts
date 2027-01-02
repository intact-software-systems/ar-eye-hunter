import { describe, expect, it } from 'vitest';

import { openQuestions, receiveQuestion } from '../../../apps/rallar-stage/src/host/guest-questions.ts';
import {
    inviteGuest,
    receiveLine,
    takeStageBack,
    toInvitableGuests
} from '../../../apps/rallar-stage/src/host/guest-turn.ts';
import { startHostedShow } from '../../../apps/rallar-stage/src/host/hosted-show.ts';
import { startShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const MAJA = { principalId: 'maja', name: 'Maja' };
const JONAS = { principalId: 'jonas', name: 'Jonas' };
const started = startHostedShow(startShow('Friday quiz', 'a'.repeat(64)));
const ask = (id: string) => ({ kind: 'question', id, order: 1, text: 'Why?' }) as const;
const asked = receiveQuestion(receiveQuestion(openQuestions(started), MAJA, ask('a')), JONAS, ask('b'));

describe('a turn on stage', () => {
    it('has an identity of its own, also for the same guest again', () => {
        const first = inviteGuest(started, MAJA);
        const second = inviteGuest(takeStageBack(first), MAJA);
        expect(first.show.scene).toEqual({ kind: 'guest', turnId: first.show.revision, ...MAJA, line: null });
        expect(second.show.scene).toEqual({ kind: 'guest', turnId: second.show.revision, ...MAJA, line: null });
        expect(second.show.revision).toBeGreaterThan(first.show.revision);
    });

    it('settles the question of that guest alone, and the host goes on with the others', () => {
        const back = takeStageBack(inviteGuest(asked, MAJA));
        expect(back.show.scene).toEqual({ kind: 'questions', shown: null, waitingIds: ['b'], doneIds: ['a'] });
    });

    it('ends with the join code when the host took no questions', () => {
        expect(takeStageBack(inviteGuest(started, MAJA)).show.scene).toEqual({ kind: 'line', line: '' });
    });

    it('keeps the last line in a new revision', () => {
        const turn = inviteGuest(started, MAJA);
        const line = { order: 5, text: 'Hello!' };
        const spoken = receiveLine(turn, { turnId: turn.show.revision, line });
        expect(spoken.show).toMatchObject({ revision: turn.show.revision + 1, scene: { ...turn.show.scene, line } });
    });
});

describe('whom the host can invite', () => {
    const screen = { principalId: 'screen', name: 'Big screen', canSend: false };
    const namesake = { principalId: 'namesake', name: 'Big screen', canSend: false };
    const maja = { ...MAJA, canSend: false };

    it('is every guest in the room, but not the big screen', () => {
        expect(toInvitableGuests(started, [screen, maja])).toEqual([maja]);
    });

    it('is also a guest with the name of the big screen who has asked something, which the big screen never does', () => {
        const hosted = receiveQuestion(openQuestions(started), namesake, ask('c'));
        expect(toInvitableGuests(hosted, [screen, namesake, maja])).toEqual([namesake, maja]);
    });

    it('is nobody while the host does not know who is in the room', () => {
        expect(toInvitableGuests(asked, undefined)).toEqual([]);
    });
});
