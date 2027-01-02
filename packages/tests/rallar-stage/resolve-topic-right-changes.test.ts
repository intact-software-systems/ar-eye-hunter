import { expect, it } from 'vitest';

import { resolveMissingTopicRights } from '../../../apps/rallar-stage/src/host/resolve-missing-topic-rights.ts';
import { SHOW_TOPIC_ID } from '../../../apps/rallar-stage/src/show/show-topic.ts';

const group = { ownerPrincipalId: 'host' };
const host = { principalId: 'host', status: 'active' } as const;
const guest = { principalId: 'guest', status: 'active' } as const;
const gone = { principalId: 'gone', status: 'left' } as const;

it('lets only the host publish and every other member present follow', () => {
    expect(resolveMissingTopicRights({ group, members: [host, guest, gone], publicationGrants: [] })).toEqual([
        { principalId: 'host', rights: { publish: true, subscribe: false } },
        { principalId: 'guest', rights: { publish: false, subscribe: true } }
    ]);
});

it('asks for nothing that is already given', () => {
    expect(resolveMissingTopicRights({
        group,
        members: [host, guest],
        publicationGrants: [
            { principalId: 'host', topics: { [SHOW_TOPIC_ID]: { publish: true, subscribe: false } } },
            { principalId: 'guest', topics: { [SHOW_TOPIC_ID]: { publish: false, subscribe: true } } }
        ]
    })).toEqual([]);
});

it('does not take a right on another topic for one on the show', () => {
    expect(resolveMissingTopicRights({
        group,
        members: [guest],
        publicationGrants: [{ principalId: 'guest', topics: { other: { publish: false, subscribe: true } } }]
    })).toEqual([{ principalId: 'guest', rights: { publish: false, subscribe: true } }]);
});
