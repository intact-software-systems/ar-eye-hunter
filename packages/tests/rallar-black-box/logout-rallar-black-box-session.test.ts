import { describe, expect, it } from 'vitest';

import type { AuthSession } from '@shared/api/api-config.ts';

import {
    logoutRallarBlackBoxSession,
    type RallarBlackBoxLogoutFacade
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

// D1135: after a logout the screen shows the session the tab runs as, read through its facade, not the stored key.
describe('rallar-black-box logout', () => {
    it('reports no session in a tab that runs as none, as its facade reads it', async () => {
        const calls: string[] = [];
        const reported: Array<AuthSession | undefined> = [];

        await logoutRallarBlackBoxSession(
            toLogoutFacade(calls, { tabSession: undefined, disconnectFailure: undefined }),
            (session) => reported.push(session)
        );

        expect({ calls, reported }).toEqual({
            calls: ['disconnect', 'logout', 'read tab session'],
            reported: [undefined]
        });
    });

    it('still logs out and reports the tab\'s session when the disconnect fails, then fails', async () => {
        const calls: string[] = [];
        const reported: Array<AuthSession | undefined> = [];
        const failure = new Error('disconnect failed');

        const outcome = logoutRallarBlackBoxSession(
            toLogoutFacade(calls, { tabSession: TAB_SESSION, disconnectFailure: failure }),
            (session) => reported.push(session)
        );

        await expect(outcome).rejects.toBe(failure);
        expect({ calls, reported }).toEqual({
            calls: ['disconnect', 'logout', 'read tab session'],
            reported: [TAB_SESSION]
        });
    });
});
