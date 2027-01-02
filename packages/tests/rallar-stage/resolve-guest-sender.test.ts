import { expect, it } from 'vitest';

import { resolveGuestSender } from '../../../apps/rallar-stage/src/audience/resolve-guest-sender.ts';

const room = {
    group: { ownerPrincipalId: 'host' },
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
} as object as NonNullable<Parameters<typeof resolveGuestSender>[0]>;

it('knows a guest by the session the server has proven', () => {
    expect(resolveGuestSender(room, 'maja-page')).toEqual({ principalId: 'maja', name: 'Maja' });
});

it.each(['host-page', 'maja-old-page', 'gone-page', 'unknown-page', 'maja'])('knows no guest by %s', (senderId) => {
    expect(resolveGuestSender(room, senderId)).toBeUndefined();
});

it('knows nobody without a room', () => {
    expect(resolveGuestSender(undefined, 'maja-page')).toBeUndefined();
});
