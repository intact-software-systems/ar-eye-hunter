// @vitest-environment happy-dom

import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toAuthSessionHoldName } from '@shared-web/browser/session/browser-tab-session.ts';
import { AUTH_SESSION_STORAGE_KEY, type AuthSession } from '@shared/api/api-config.ts';
import { resetAuthSessionStorage } from '@shared/api/auth.ts';

import type { AdmittedGuestVisit } from '../../../apps/grumpy-town/src/online/guest-visit.ts';
import { openGuestMatch } from '../../../apps/grumpy-town/src/online/open-guest-match.ts';
import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';
import { createDefaultApiMiddlewareTestDouble } from '../shared-web/api-middleware-test-double.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

/** The session ids whose browser AL runtime rows the page purged, at the boundary the platform's own tests watch. */
const purged = vi.hoisted(() => {
    // The page's tab session reads the runtime's Web Locks as its modules load; happy-dom's navigator has none.
    const { locks } = process.getBuiltinModule('node:worker_threads');
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => locks });
    return [] as string[];
});
vi.mock(import('@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts'), () => ({
    deleteBrowserALRuntimeEntriesForSession: async (sessionId: string) => {
        purged.push(sessionId);
        return { dbNames: [], storeName: 'entries', keyPrefixes: [], scanned: 0, deleted: 0 };
    }
}));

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

/** Another tab of the origin that runs as the session: it holds the session's shared Web Lock until released. */
function holdSessionInAnotherTab(sessionId: string): () => Promise<void> {
    const hold = Promise.withResolvers<void>();
    const released = navigator.locks.request(toAuthSessionHoldName(sessionId), { mode: 'shared' }, () => hold.promise);
    return async () => {
        hold.resolve();
        await released;
    };
}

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

    let respond: (url: string) => Response;

    beforeAll(() => {
        configureTestCacheRepositories();
        vi.stubGlobal('fetch', async (url: string) => respond(url));
    });

    beforeEach(() => {
        respond = () => {
            throw new TypeError('The test page has no server.');
        };
        purged.length = 0;
    });

    afterEach(async () => {
        opened?.page.abort();
        opened?.stopListening();
        opened = undefined;
        await rallar.auth.endLocalSession();
        resetAuthSessionStorage();
        localStorage.clear();
        document.body.replaceChildren();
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
        respond = () => new Response('{}', { status: 403 });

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
            reasons: ['login', 'expired'],
            storedAccount: JSON.stringify(ACCOUNT)
        });
    });

    it('reports a guest session it could not end when guest access ends', async () => {
        respond = () => new Response('{}', { status: 403 });
        const warnings: string[] = [];
        const warn = vi.spyOn(console, 'warn').mockImplementation((...parts) => {
            warnings.push(parts.join(' '));
        });
        const endLocalSession = vi.spyOn(rallar.auth, 'endLocalSession').mockRejectedValueOnce(new Error('rows are locked'));
        onTestFinished(() => {
            warn.mockRestore();
            endLocalSession.mockRestore();
        });

        opened = await openGuestPage();

        await vi.waitFor(() => expect(warnings).toEqual(['Guest session cleanup incomplete: rows are locked']));
    });

    it('is not asked about by the match itself when its connect fails', async () => {
        const requests: string[] = [];
        respond = (url) => {
            requests.push(url);
            return new Response('{}', { status: 503 });
        };
        opened = await openGuestPage();
        await vi.waitFor(() => expect(document.body.textContent).toContain('Your seat is saved.'));
        expect(requests.filter((url) => url.includes(`/groups/${VISIT.room}`))).toEqual([]);
    });

    it('is told that the seat has ended by the platform, without asking the room itself after a policy close', async () => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const auth = vi.spyOn(rallar.auth, 'onChange');
        onTestFinished(() => {
            lifecycle.mockRestore();
            auth.mockRestore();
        });
        opened = await openGuestPage();
        await vi.waitFor(() => expect(document.body.textContent).toContain('Your seat is saved.'));
        const requests: string[] = [];
        respond = (url) => {
            requests.push(url);
            return new Response('{}', { status: 403 });
        };

        for (const [listener] of lifecycle.mock.calls) {
            listener({ kind: 'close', status: rallar.ws.status(), code: 1008, atEpochMs: Date.now() });
        }
        expect(requests).toEqual([]);
        expect(document.body.textContent).toContain('Your seat is saved.');

        // The last listener is the match's own; the first belongs to this test.
        auth.mock.calls.at(-1)?.[0]({ authenticated: false, reason: 'expired' });
        expect(document.querySelector('[role=alert]')?.textContent)
            .toBe('Guest access has ended. Ask the owner for a fresh invitation.');
    });

    it('leaves a refused join after a lost clock to the platform, which alone says that the seat has ended', async () => {
        const lifecycle = vi.spyOn(rallar.ws, 'onLifecycle');
        const auth = vi.spyOn(rallar.auth, 'onChange');
        const connect = vi.spyOn(rallar, 'connect');
        const join = vi.spyOn(rallar.rooms, 'join').mockRejectedValue(new ApiHttpError('POST', '/presence', 403, 'Refused'));
        onTestFinished(() => {
            for (const spy of [lifecycle, auth, connect, join]) {
                spy.mockRestore();
            }
        });
        opened = await openGuestPage();
        await vi.waitFor(() => expect(document.body.textContent).toContain('Your seat is saved.'));
        connect.mockResolvedValue(createDefaultApiMiddlewareTestDouble());
        const status = document.querySelector('[role=status]')!;
        status.textContent = '';

        for (const [listener] of lifecycle.mock.calls) {
            listener({
                kind: 'disconnected',
                status: rallar.ws.status(),
                reason: 'server-clock-ended: Remote clock observation has expired.',
                atEpochMs: Date.now()
            });
        }
        status.textContent = '';
        await vi.waitFor(() => expect(status.textContent).toBe('Your seat is saved. Reconnect to play.'));
        expect(document.querySelector('[role=alert]')?.textContent ?? '').not.toContain('Guest access has ended.');

        auth.mock.calls.at(-1)?.[0]({ authenticated: false, reason: 'expired' });
        expect(document.querySelector('[role=alert]')?.textContent)
            .toBe('Guest access has ended. Ask the owner for a fresh invitation.');
    });

    // D120, D1135: the guest's entry is a login over the stored account, which no tab then runs as.
    it('purges the stored account\'s browser AL runtime rows when no other tab holds its session', async () => {
        localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(ACCOUNT));

        opened = await openGuestPage();

        expect(purged).toEqual([ACCOUNT.sessionId]);
    });

    it('keeps the stored account\'s browser AL runtime rows while another tab holds its session', async () => {
        localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(ACCOUNT));
        const releaseOtherTab = holdSessionInAnotherTab(ACCOUNT.sessionId);
        onTestFinished(releaseOtherTab);

        opened = await openGuestPage();

        expect(purged).toEqual([]);
    });
});
