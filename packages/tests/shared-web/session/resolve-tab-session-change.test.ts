import { resolveTabSessionChange } from '@shared-web/browser/session/resolve-tab-session-change.ts';
import { describe, expect, it } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const pinned = createDefaultApiMiddlewareTestDouble().session;
const GUEST_ROOM = { applicationId: 'event', workspaceId: 'park', groupId: 'court' };

describe('what a tab does when the stored session differs from its own (D1135)', () => {
    it('keeps its session when the stored one renews it with a new token', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, accessToken: 'renewed', expiresAtEpochMs: pinned.expiresAtEpochMs + 1 }))
            .toBe('keep');
    });

    it('stops when another user\'s session is stored', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, clientId: 'principal-2', sessionId: 'session-2' })).toBe('stop');
    });

    it('follows when the same user logs in again in another tab, since a login makes a new session', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, sessionId: 'session-2', accessToken: 'token-2' })).toBe('follow');
    });

    it('follows by the client id the server issues the user, not by the name it shows', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, username: 'renamed', sessionId: 'session-2' })).toBe('follow');
        expect(resolveTabSessionChange(pinned, { ...pinned, clientId: 'principal-2', sessionId: 'session-2' })).toBe('stop');
    });

    it.each([
        ['the tab runs as a room guest', { ...pinned, guestRoom: GUEST_ROOM }, { ...pinned, sessionId: 'session-2' }],
        ['the stored session is a room guest\'s', pinned, { ...pinned, sessionId: 'session-2', guestRoom: GUEST_ROOM }],
        ['both are room guests', { ...pinned, guestRoom: GUEST_ROOM }, { ...pinned, sessionId: 'session-2', guestRoom: GUEST_ROOM }]
    ])('stops when %s, since a guest cannot be proven the same user', (_, own, stored) => {
        expect(resolveTabSessionChange(own, stored)).toBe('stop');
    });

    it('stops when no session is stored any more', () => {
        expect(resolveTabSessionChange(pinned, undefined)).toBe('stop');
    });
});
