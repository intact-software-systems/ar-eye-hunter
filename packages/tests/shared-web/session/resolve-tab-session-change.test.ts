import { resolveTabSessionChange } from '@shared-web/browser/session/resolve-tab-session-change.ts';
import { describe, expect, it } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const pinned = createDefaultApiMiddlewareTestDouble().session;

describe('what a tab does when the stored session differs from its own (D1135)', () => {
    it('keeps its session when the stored one renews it with a new token', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, accessToken: 'renewed', expiresAtEpochMs: pinned.expiresAtEpochMs + 1 }))
            .toBe('keep');
    });

    it('stops when another user\'s session is stored', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, clientId: 'principal-2', sessionId: 'session-2' })).toBe('stop');
    });

    it('stops when the same user logs in again, since a login makes a new session', () => {
        expect(resolveTabSessionChange(pinned, { ...pinned, sessionId: 'session-2', accessToken: 'token-2' })).toBe('stop');
    });

    it('stops when no session is stored any more', () => {
        expect(resolveTabSessionChange(pinned, undefined)).toBe('stop');
    });
});
