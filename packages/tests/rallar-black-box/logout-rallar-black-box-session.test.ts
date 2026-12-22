import { describe, expect, it } from 'vitest';

import type { AuthSession } from '@shared/api/api-config.ts';

import {
    logoutRallarBlackBoxSession,
    type RallarBlackBoxLogoutFacade,
    type RallarBlackBoxLogoutInput
} from '../../../apps/rallar-black-box/src/app/logout-rallar-black-box-session.ts';

const TAB_SESSION: AuthSession = {
    clientId: 'client',
    accessToken: 'token',
    username: 'user',
    sessionId: 'tab-session',
    expiresAtEpochMs: Date.now() + 60_000
};

interface LogoutFacadeFixture {
    readonly tabSession: AuthSession | undefined;
    readonly disconnectFailure: Error | undefined;
}

function toLogoutFacade(calls: string[], fixture: LogoutFacadeFixture): RallarBlackBoxLogoutFacade {
    return {
        configure: () => {},
        disconnect: async () => {
            calls.push('disconnect');
            if (fixture.disconnectFailure) {
                throw fixture.disconnectFailure;
            }
        },
        session: () => {
            calls.push('read tab session');
            return fixture.tabSession;
        },
        auth: {
            logout: async () => {
                calls.push('logout');
            }
        }
    };
}

const STORED_SESSION: AuthSession = { ...TAB_SESSION, sessionId: 'stored-session' };

function toLogoutInput(
    reported: Array<AuthSession | undefined>,
    loadFacade: RallarBlackBoxLogoutInput['loadFacade']
): RallarBlackBoxLogoutInput {
    return {
        loadFacade,
        apiBaseUrl: 'http://localhost:18080',
        readStoredSession: () => STORED_SESSION,
        onSessionRead: (session) => reported.push(session)
    };
}

// D1135: after a logout the screen shows the session the tab runs as, read through its facade, not the stored key.
describe('rallar-black-box logout', () => {
    it('reports no session in a tab that runs as none, as its facade reads it', async () => {
        const calls: string[] = [];
        const reported: Array<AuthSession | undefined> = [];

        await logoutRallarBlackBoxSession(toLogoutInput(
            reported,
            async () => toLogoutFacade(calls, { tabSession: undefined, disconnectFailure: undefined })
        ));

        expect({ calls, reported }).toEqual({
            calls: ['disconnect', 'logout', 'read tab session'],
            reported: [undefined]
        });
    });

    it('still logs out and reports the tab\'s session when the disconnect fails, then fails', async () => {
        const calls: string[] = [];
        const reported: Array<AuthSession | undefined> = [];
        const failure = new Error('disconnect failed');

        const outcome = logoutRallarBlackBoxSession(toLogoutInput(
            reported,
            async () => toLogoutFacade(calls, { tabSession: TAB_SESSION, disconnectFailure: failure })
        ));

        await expect(outcome).rejects.toBe(failure);
        expect({ calls, reported }).toEqual({
            calls: ['disconnect', 'logout', 'read tab session'],
            reported: [TAB_SESSION]
        });
    });

    // No module of a page whose facade never loaded pinned a session, so such a tab runs as the stored one.
    it('reports the stored session when the facade fails to load, then fails', async () => {
        const reported: Array<AuthSession | undefined> = [];
        const failure = new Error('The facade module failed to load.');

        const outcome = logoutRallarBlackBoxSession(toLogoutInput(reported, () => Promise.reject(failure)));

        await expect(outcome).rejects.toBe(failure);
        expect(reported).toEqual([STORED_SESSION]);
    });

    it('reports the tab\'s session, without a logout, when configuring the facade fails, then fails', async () => {
        const calls: string[] = [];
        const reported: Array<AuthSession | undefined> = [];
        const failure = new Error('The API base URL conflicts with the configured one.');
        const facade = toLogoutFacade(calls, { tabSession: TAB_SESSION, disconnectFailure: undefined });

        const outcome = logoutRallarBlackBoxSession(toLogoutInput(reported, async () => ({
            ...facade,
            configure: () => {
                throw failure;
            }
        })));

        await expect(outcome).rejects.toBe(failure);
        expect({ calls, reported }).toEqual({ calls: ['read tab session'], reported: [TAB_SESSION] });
    });
});
