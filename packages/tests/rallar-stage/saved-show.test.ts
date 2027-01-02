// @vitest-environment happy-dom
import '../setup-browser-indexeddb.ts';

import { expect, it, vi } from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';

import { createShow } from '../../../apps/rallar-stage/src/host/create-show.ts';
import { openQuestions, receiveQuestion } from '../../../apps/rallar-stage/src/host/guest-questions.ts';
import { inviteGuest } from '../../../apps/rallar-stage/src/host/guest-turn.ts';
import { openPoll, receiveVote } from '../../../apps/rallar-stage/src/host/poll/poll.ts';
import { decodeSavedShow, readSavedShow, type SavedShow } from '../../../apps/rallar-stage/src/host/saved-show.ts';
import { FakeStageRallar, HOST, toSavedShow } from './stage-fakes.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const saved = toSavedShow('show-room');
const asked = receiveQuestion(openQuestions(saved), { principalId: 'maja', name: 'Maja' }, {
    kind: 'question',
    id: ID,
    order: 1,
    text: 'Why?'
});
const poll = openPoll(asked, { question: 'Yes?', choices: ['Yes', 'No'], rightChoice: 1 });
const voted: SavedShow = {
    ...saved,
    ...receiveVote(poll, 'maja', { kind: 'vote', id: ID, order: 2, pollId: poll.show.revision, choice: 1 })
};

it('reads back the show the host saved, with every vote and question', () => {
    expect(voted).toMatchObject({ rightChoice: 1, votes: [{}], questions: [{}] });
    expect(decodeSavedShow(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(decodeSavedShow(JSON.parse(JSON.stringify(voted)))).toEqual(voted);
    const onStage = { ...saved, ...inviteGuest(asked, { principalId: 'maja', name: 'Maja' }) };
    expect(onStage.isBetweenQuestions).toBe(true);
    expect(decodeSavedShow(JSON.parse(JSON.stringify(onStage)))).toEqual(onStage);
});

it.each([
    ['no room', { ...saved, roomId: '' }],
    ['a broken show', { ...saved, show: { ...saved.show, revision: 0 } }],
    ['a broken invitation', { ...saved, invitation: { ...saved.invitation, verifier: 'b' } }],
    ['a broken vote', { ...voted, votes: [...voted.votes, { principalId: 'jonas' }] }],
    ['a question where a vote belongs', { ...voted, votes: [{ principalId: 'maja', vote: asked.questions[0]!.question }] }],
    ['a broken question', { ...voted, questions: [{ ...voted.questions[0], isWaiting: 'yes' }] }],
    ['a field of another version', { ...saved, cheers: 1 }]
])('does not go on with a copy that has %s', (_, copy) => {
    expect(decodeSavedShow(JSON.parse(JSON.stringify(copy)))).toBeUndefined();
});

it('takes the copy of an earlier version for no show, and the next show takes its place', async () => {
    const { roomId, invitation, show: { scene: _, ...show } } = saved;
    const write = vi.spyOn(browserCredentialStore, 'write');
    await createShow(new FakeStageRallar().facade.rooms, HOST, 'Another show');
    const key = write.mock.calls[0]![0];
    await browserCredentialStore.write(key, JSON.stringify({ roomId, invitation, show: { ...show, line: 'Welcome!' } }));
    expect(await readSavedShow(HOST)).toBeUndefined();

    const next = await createShow(new FakeStageRallar().facade.rooms, HOST, 'Friday quiz');
    expect(await readSavedShow(HOST)).toEqual(next);
});
