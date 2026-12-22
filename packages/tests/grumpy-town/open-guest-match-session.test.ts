// @vitest-environment happy-dom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { AUTH_SESSION_STORAGE_KEY, type AuthSession } from '@shared/api/api-config.ts';
import { resetAuthSessionStorage } from '@shared/api/auth.ts';

import type { AdmittedGuestVisit } from '../../../apps/grumpy-town/src/online/guest-visit.ts';
import { openGuestMatch } from '../../../apps/grumpy-town/src/online/open-guest-match.ts';
import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const ACCOUNT: AuthSession = {
    clientId: 'account-client',
    accessToken: 'account-token',
    username: 'alice',
    sessionId: 'account-session',
    expiresAtEpochMs: Date.now() + 60_000
};

const VISIT: AdmittedGuestVisit = {
    room: 'market',
    nickname: 'Grumpy Goose',
    access: {
        clientId: 'guest-client',
        sessionId: 'guest-session',
        accessToken: 'guest-token',
        issuedAtEpochMs: Date.now(),
        expiresAtEpochMs: Date.now() + 60_000
    }
};

/** A guest page of a browser that stores an account. */
async function openGuestPage() {
    const reasons: string[] = [];
    const stopListening = rallar.auth.onChange((state) => {
        reasons.push(state.reason);
    }, { emitCurrent: false });
    const page = new AbortController();
    await openGuestMatch({
        root: document.body.appendChild(document.createElement('div')),
        visit: VISIT,
        snapshot: createGroupSnapshotFixture({
            applicationId: 'grumpy-town',
            workspaceId: 'default',
            groupId: VISIT.room,
            sessionIds: [VISIT.access.sessionId]
        }),
        pageSignal: page.signal
    });
    return { page, reasons, stopListening };
}

// D1135: the guest's session enters the tab through the facade, as the tab's own login, whatever the tab read before.
describe('a Grumpy Town guest match in a browser that stores an account', () => {
    let opened: Awaited<ReturnType<typeof openGuestPage>> | undefined;

    let respond: () => Response;

    beforeAll(() => {
        configureTestCacheRepositories();
        vi.stubGlobal('fetch', async () => respond());
    });

    beforeEach(() => {
        respond = () => {
            throw new TypeError('The test page has no server.');
        };
    });

    afterEach(async () => {
        opened?.page.abort();
        opened?.stopListening();
        opened = undefined;
        await rallar.auth.endLocalSession();
        resetAuthSessionStorage();
        localStorage.clear();
    });

    it('runs a tab that already read the account as the guest, and leaves the stored account in place', async () => {
        localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(ACCOUNT));
        expect(rallar.session()?.sessionId).toBe(ACCOUNT.sessionId);

        opened = await openGuestPage();

        expect({
            session: rallar.session(),
            reasons: opened.reasons,
            storedAccount: localStorage.getItem(AUTH_SESSION_STORAGE_KEY)
        }).toEqual({
            session: {
                ...VISIT.access,
                username: VISIT.nickname,
                guestRoom: { applicationId: 'grumpy-town', workspaceId: 'default', groupId: VISIT.room }
            },
            reasons: ['login'],
            storedAccount: JSON.stringify(ACCOUNT)
        });
    });

    it('keeps the tab the guest\'s when the page leaves, so a later read does not stop it as replaced', async () => {
        localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(ACCOUNT));
        opened = await openGuestPage();

        opened.page.abort();
        await rallar.disconnect();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect({
            session: rallar.session()?.sessionId,
            reasons: opened.reasons,
            storedAccount: localStorage.getItem(AUTH_SESSION_STORAGE_KEY)
        }).toEqual({
            session: VISIT.access.sessionId,
            reasons: ['login'],
            storedAccount: JSON.stringify(ACCOUNT)
        });
    });

    it('ends the guest session in the tab when guest access ends, and leaves the stored account in place', async () => {
        localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(ACCOUNT));
        respond = () => new Response('{}', { status: 404 });

        opened = await openGuestPage();
        const page = opened;
        await vi.waitFor(() => expect(page.reasons).toHaveLength(2));
        await rallar.disconnect();

        expect({
            session: rallar.session(),
            reasons: page.reasons,
            storedAccount: localStorage.getItem(AUTH_SESSION_STORAGE_KEY)
        }).toEqual({
            session: undefined,
            reasons: ['login', 'logout'],
            storedAccount: JSON.stringify(ACCOUNT)
        });
    });
});
