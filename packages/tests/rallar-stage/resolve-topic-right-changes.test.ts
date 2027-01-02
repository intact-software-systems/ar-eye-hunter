import { expect, it } from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { resolveTopicRightChanges } from '../../../apps/rallar-stage/src/host/resolve-topic-right-changes.ts';
import { SHOW_TOPIC_ID } from '../../../apps/rallar-stage/src/show/show-topic.ts';

const BOTH = { publish: true, subscribe: true };
const FOLLOW = { publish: false, subscribe: true };
const SEND = { publish: true, subscribe: false };
const group = { ownerPrincipalId: 'host' };
const members = [
    { principalId: 'host', status: 'active' },
    { principalId: 'maja', status: 'active' },
    { principalId: 'jonas', status: 'active' },
    { principalId: 'gone', status: 'left' }
] as const;
const line = { kind: 'line', line: '' } as const;
const majaOnStage = { kind: 'guest', turnId: 2, principalId: 'maja', name: 'Maja', line: null } as const;

function toRoom(given: Readonly<Record<string, typeof BOTH>>, topicId = SHOW_TOPIC_ID) {
    const publicationGrants = Object.entries(given)
        .map(([principalId, rights]) => ({ principalId, topics: { [topicId]: rights } }));
    return { group, members, publicationGrants } as object as GroupSnapshot;
}

it('lets everybody in the room follow, and only the host send', () => {
    expect(resolveTopicRightChanges(toRoom({}), line)).toEqual([
        { kind: 'grant', principalId: 'host', rights: BOTH },
        { kind: 'grant', principalId: 'maja', rights: FOLLOW },
        { kind: 'grant', principalId: 'jonas', rights: FOLLOW }
    ]);
});

it('gives the guest on stage only what is missing, and nobody else', () => {
    expect(resolveTopicRightChanges(toRoom({ host: BOTH, maja: FOLLOW, jonas: FOLLOW }), majaOnStage))
        .toEqual([{ kind: 'grant', principalId: 'maja', rights: SEND }]);
});

it('asks for nothing that is already so', () => {
    expect(resolveTopicRightChanges(toRoom({ host: BOTH, maja: FOLLOW, jonas: FOLLOW }), line)).toEqual([]);
    expect(resolveTopicRightChanges(toRoom({ host: BOTH, maja: BOTH, jonas: FOLLOW }), majaOnStage)).toEqual([]);
});

it('takes back the right to send alone, from everybody who is not on stage', () => {
    const revoked = { kind: 'revoke', principalId: 'jonas', rights: SEND };
    expect(resolveTopicRightChanges(toRoom({ host: BOTH, maja: BOTH, jonas: BOTH }), majaOnStage)).toEqual([revoked]);
    expect(resolveTopicRightChanges(toRoom({ host: BOTH, maja: FOLLOW, jonas: SEND }), line)).toEqual([
        { kind: 'grant', principalId: 'jonas', rights: FOLLOW },
        revoked
    ]);
});

it('does not take a right on another topic for one on the show', () => {
    expect(resolveTopicRightChanges(toRoom({ host: BOTH, maja: BOTH, jonas: BOTH }, 'other'), line)).toHaveLength(3);
});
