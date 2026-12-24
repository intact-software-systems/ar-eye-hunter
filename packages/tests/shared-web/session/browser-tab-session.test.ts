import {
    BrowserTabSession,
    createDefaultBrowserTabSession,
    toAuthSessionHoldName
} from '@shared-web/browser/session/browser-tab-session.ts';
import { AUTH_SESSION_STORAGE_KEY, type AuthSession } from '@shared/api/api-config.ts';
import { writeSession } from '@shared/api/auth.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InMemoryPublicationKeyLocks } from '../../shared/signature/publication-key-store-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const OWN = createDefaultApiMiddlewareTestDouble().session;
const OTHER = { ...OWN, clientId: 'principal-2', sessionId: 'session-2', accessToken: 'token-2' };
const SAME_USER_AGAIN = { ...OWN, sessionId: 'session-2', accessToken: 'token-2' };
const GUEST_ROOM = { applicationId: 'event', workspaceId: 'park', groupId: 'court' };

describe('the session a tab runs as (D1135)', () => {
    beforeEach(() => {
        const storage = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key)
        });
    });

    afterEach(() => vi.unstubAllGlobals());

    it('adopts the stored session at its first read and holds it for the tab', async () => {
        const tab = createTab(OWN);

        expect(tab.session.read()).toEqual(OWN);

        expect(await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId))).toBe(true);
    });

    it('takes a renewal of its own session', () => {
        const tab = createTab(OWN);
        tab.session.read();
        const renewed = { ...OWN, accessToken: 'renewed' };
        tab.store(renewed);

        expect(tab.session.read()).toEqual(renewed);
        expect(tab.replaced).toEqual([]);
    });

    it.each([['another user', OTHER], ['a room guest of the same client', { ...OWN, sessionId: 'session-2', guestRoom: GUEST_ROOM }], [
        'nobody',
        undefined
    ]])(
        'stops once, reading no session, when %s is stored',
        (_, stored: AuthSession | undefined) => {
            const tab = createTab(OWN);
            tab.session.read();
            tab.store(stored);

            const reads = [tab.session.read(), tab.session.read()];
            tab.store(OWN);

            expect({ reads, afterOwnReturns: tab.session.read(), replaced: tab.replaced, isReplaced: tab.session.isReplaced() })
                .toEqual({ reads: [undefined, undefined], afterOwnReturns: undefined, replaced: [OWN], isReplaced: true });
        }
    );

    describe('while the browser blocks the storage', () => {
        let isBlocked: boolean;
        let reported: string[];

        beforeEach(() => {
            isBlocked = true;
            reported = [];
            vi.spyOn(console, 'error').mockImplementation((message: string) => void reported.push(message));
        });

        afterEach(() => vi.restoreAllMocks());

        function createBlockableTab(readStored: () => AuthSession | undefined): BrowserTabSession {
            return new BrowserTabSession({
                readStoredSession: () => {
                    if (isBlocked) {
                        throw new DOMException('The storage is blocked.', 'SecurityError');
                    }
                    return readStored();
                },
                holds: undefined
            });
        }

        it('reads no session and reports it once, then goes on as the session it had', () => {
            const tab = createBlockableTab(() => OWN);
            isBlocked = false;
            tab.read();
            isBlocked = true;

            expect(() => tab.read()).toThrow('The storage is blocked.');
            expect([tab.readUnlessBlocked(), tab.readUnlessBlocked()]).toEqual([undefined, undefined]);
            expect(reported).toEqual(['The stored Rallar session cannot be read']);
            expect({ pinned: tab.readPinned(), isReplaced: tab.isReplaced() }).toEqual({ pinned: OWN, isReplaced: false });
            isBlocked = false;
            expect(tab.readUnlessBlocked()).toEqual(OWN);
        });

        it('stops afterwards when another user was stored meanwhile', () => {
            let stored: AuthSession = OWN;
            const tab = createBlockableTab(() => stored);
            isBlocked = false;
            tab.read();
            isBlocked = true;
            stored = OTHER;
            tab.readUnlessBlocked();
            isBlocked = false;

            expect({ read: tab.readUnlessBlocked(), isReplaced: tab.isReplaced() }).toEqual({ read: undefined, isReplaced: true });
        });
    });

    it('follows quietly when the same user\'s newer session is stored, running as it from that read on', () => {
        const tab = createTab(OWN);
        tab.session.read();
        tab.store(SAME_USER_AGAIN);

        expect({ read: tab.session.read(), pinned: tab.session.readPinned(), replaced: tab.replaced, isReplaced: tab.session.isReplaced() })
            .toEqual({ read: SAME_USER_AGAIN, pinned: SAME_USER_AGAIN, replaced: [], isReplaced: false });
    });

    it('follows at a storage event too, and moves its hold from the old session to the new one', async () => {
        const page = new EventTarget();
        const tab = createTab(OWN);
        tab.session.startStorageWatch(page);
        tab.session.read();
        tab.store(SAME_USER_AGAIN);

        page.dispatchEvent(toStorageEvent(AUTH_SESSION_STORAGE_KEY));

        // The tab's own hold read waits for the old hold's release.
        const oldHeld = await tab.session.readHeld(OWN.sessionId);
        expect({
            pinned: tab.session.readPinned(),
            oldHeld,
            oldHeldByAnyTab: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)),
            newHeld: await tab.holds.readHeld(toAuthSessionHoldName(SAME_USER_AGAIN.sessionId))
        }).toEqual({ pinned: SAME_USER_AGAIN, oldHeld: false, oldHeldByAnyTab: false, newHeld: true });
    });

    it('keeps holding its session once stopped, so another tab\'s login keeps its rows', async () => {
        const tab = createTab(OWN);
        tab.session.read();
        tab.store(OTHER);
        tab.session.read();

        expect(await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId))).toBe(true);
    });

    it('stops at a storage event for the session key, before anything reads it', () => {
        const tab = createTab(OWN);
        const page = new EventTarget();
        tab.session.startStorageWatch(page);
        tab.session.read();
        tab.store(OTHER);

        page.dispatchEvent(toStorageEvent('other.key'));
        const beforeSessionKeyEvent = [...tab.replaced];
        page.dispatchEvent(toStorageEvent(AUTH_SESSION_STORAGE_KEY));

        expect({ beforeSessionKeyEvent, after: tab.replaced }).toEqual({ beforeSessionKeyEvent: [], after: [OWN] });
    });

    it('watches the page\'s storage events where the page has a window', () => {
        const page = new EventTarget();
        vi.stubGlobal('window', page);
        writeSession(OWN);
        const tabSession = createDefaultBrowserTabSession();
        const replaced: AuthSession[] = [];
        tabSession.onReplaced((session) => {
            replaced.push(session);
        });
        tabSession.read();
        writeSession(OTHER);

        page.dispatchEvent(toStorageEvent(AUTH_SESSION_STORAGE_KEY));

        expect(replaced).toEqual([OWN]);
    });

    it('does not adopt at a storage event while it runs as no session', () => {
        const tab = createTab(undefined);
        const page = new EventTarget();
        tab.session.startStorageWatch(page);
        tab.store(OTHER);

        page.dispatchEvent(toStorageEvent(AUTH_SESSION_STORAGE_KEY));

        expect(tab.session.readPinned()).toBeUndefined();
    });

    it('runs as the session of its own login again after a stop, and holds only that one', async () => {
        const tab = createTab(OWN);
        tab.session.read();
        tab.store(OTHER);
        tab.session.read();
        const next = { ...OWN, sessionId: 'session-3' };
        tab.store(next);

        tab.session.pin(next);
        // Read with no await after the pin: a login tells its app in the turn it pins, and the app reads the session there.
        const inTheSameTurn = { pinned: tab.session.readPinned(), replaced: tab.session.isReplaced() };

        // The tab's own hold read waits for the old hold's release.
        const ownHeld = await tab.session.readHeld(OWN.sessionId);
        expect({
            inTheSameTurn,
            read: tab.session.read(),
            ownHeld,
            ownHeldByAnyTab: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)),
            nextHeld: await tab.holds.readHeld(toAuthSessionHoldName(next.sessionId))
        }).toEqual({
            inTheSameTurn: { pinned: next, replaced: false },
            read: next,
            ownHeld: false,
            ownHeldByAnyTab: false,
            nextHeld: true
        });
    });

    it('releases its session at its own end and adopts the stored session after it', async () => {
        const tab = createTab(OWN);
        tab.session.read();

        await tab.session.end(OWN);
        tab.store(OTHER);

        expect({ held: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)), read: tab.session.read() })
            .toEqual({ held: false, read: OTHER });
    });

    it('runs as the session it ended again, holding it, when a later read finds it stored', async () => {
        const tab = createTab(OWN);
        tab.session.read();
        await tab.session.end(OWN);

        expect({ read: tab.session.read(), pinned: tab.session.readPinned(), held: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)) })
            .toEqual({ read: OWN, pinned: OWN, held: true });
    });

    it('keeps running as a later login when an earlier session\'s end finishes', async () => {
        const tab = createTab(OWN);
        tab.session.read();
        tab.store(OTHER);
        tab.session.pin(OTHER);

        await tab.session.end(OWN);

        expect(tab.session.readPinned()).toEqual(OTHER);
    });

    it('keeps running as its session when an end names another user\'s whose ids join to the same key', async () => {
        const own = { ...OWN, clientId: 'one:two', sessionId: 'three' };
        const tab = createTab(own);
        tab.session.read();

        await tab.session.end({ ...OWN, clientId: 'one', sessionId: 'two:three' });

        expect(tab.session.readPinned()).toEqual(own);
    });

    it('reads another tab\'s hold of a session', async () => {
        const holds = new InMemoryPublicationKeyLocks();
        const tabA = createTab(OWN, holds);
        tabA.session.read();
        const tabB = createTab(OWN, holds);

        expect([await tabB.session.readHeld(OWN.sessionId), await tabB.session.readHeld('session-unheld')]).toEqual([true, false]);
    });

    it('reads no session as held in a runtime without Web Locks', async () => {
        const tab = new BrowserTabSession({ readStoredSession: () => OWN, holds: undefined });
        tab.read();

        expect(await tab.readHeld(OWN.sessionId)).toBe(false);
    });
});

interface TabFixture {
    readonly session: BrowserTabSession;
    readonly holds: InMemoryPublicationKeyLocks;
    readonly replaced: AuthSession[];
    store(session: AuthSession | undefined): void;
}

function createTab(initial: AuthSession | undefined, holds = new InMemoryPublicationKeyLocks()): TabFixture {
    let stored = initial;
    const replaced: AuthSession[] = [];
    const session = new BrowserTabSession({ readStoredSession: () => stored, holds });
    session.onReplaced((pinned) => {
        replaced.push(pinned);
    });
    return {
        session,
        holds,
        replaced,
        store: (next) => {
            stored = next;
        }
    };
}

function toStorageEvent(key: string): Event {
    return Object.assign(new Event('storage'), { key });
}
