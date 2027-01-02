import { expect, it } from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { resolveGuestSender } from '../../../apps/rallar-stage/src/audience/resolve-guest-sender.ts';
import { STAGE_SCOPE } from '../../../apps/rallar-stage/src/show/show-topic.ts';
import { toMessageFrom } from './stage-fakes.ts';

const room = {
    group: { ...STAGE_SCOPE, groupId: 'show-room', ownerPrincipalId: 'host' },
    members: [
        { principalId: 'host', status: 'active' },
        { principalId: 'maja', status: 'active', guestLease: { displayName: 'Maja' } },
        { principalId: 'gone', status: 'left' }
    ],
    activeSessions: [
        { sessionId: 'host-page', principalId: 'host', status: 'active' },
        { sessionId: 'maja-page', principalId: 'maja', status: 'active' },
        { sessionId: 'maja-old-page', principalId: 'maja', status: 'expired' },
        { sessionId: 'gone-page', principalId: 'gone', status: 'active' }
    ]
} as object as GroupSnapshot;

it('knows a guest by the session the server has proven', () => {
    expect(resolveGuestSender(toMessageFrom('maja-page'), room)).toEqual({ principalId: 'maja', name: 'Maja' });
});

it.each(['host-page', 'maja-old-page', 'gone-page', 'unknown-page', 'maja'])('knows no guest by %s', (senderId) => {
    expect(resolveGuestSender(toMessageFrom(senderId), room)).toBeUndefined();
});

it('knows no guest by a message for another room', () => {
    expect(resolveGuestSender(toMessageFrom('maja-page', 'other-room'), room)).toBeUndefined();
});
