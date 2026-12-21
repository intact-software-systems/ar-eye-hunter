import { BrowserTabSession, toAuthSessionHoldName } from '@shared-web/browser/session/browser-tab-session.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { AUTH_SESSION_STORAGE_KEY } from '@shared/api/auth-session-storage-key.ts';
import { describe, expect, it } from 'vitest';

import { InMemoryPublicationKeyLocks } from '../../shared/signature/publication-key-store-fixtures.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const OWN = createDefaultApiMiddlewareTestDouble().session;
const OTHER = { ...OWN, clientId: 'principal-2', sessionId: 'session-2', accessToken: 'token-2' };

describe('the session a tab runs as (D1135)', () => {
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

    it.each([['another user', OTHER], ['the same user', { ...OWN, sessionId: 'session-2' }], ['nobody', undefined]])(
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

        await tab.session.pin(next);

        expect({
            read: tab.session.read(),
            ownHeld: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)),
            nextHeld: await tab.holds.readHeld(toAuthSessionHoldName(next.sessionId))
        }).toEqual({ read: next, ownHeld: false, nextHeld: true });
    });

    it('releases its session at its own end and adopts the stored session after it', async () => {
        const tab = createTab(OWN);
        tab.session.read();

        await tab.session.end(OWN);
        tab.store(OTHER);

        expect({ held: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)), read: tab.session.read() })
            .toEqual({ held: false, read: OTHER });
    });

    it('does not take up again, by a read, the session it ended while that session is still stored', async () => {
        const tab = createTab(OWN);
        tab.session.read();

        await tab.session.end(OWN);

        expect({ read: tab.session.read(), pinned: tab.session.readPinned(), held: await tab.holds.readHeld(toAuthSessionHoldName(OWN.sessionId)) })
            .toEqual({ read: OWN, pinned: undefined, held: false });
    });

    it('takes up the session it ended again once a read found none stored', async () => {
        const tab = createTab(OWN);
        tab.session.read();
        await tab.session.end(OWN);
        tab.store(undefined);
        tab.session.read();
        tab.store(OWN);

        expect({ read: tab.session.read(), pinned: tab.session.readPinned() }).toEqual({ read: OWN, pinned: OWN });
    });

    it('keeps running as a later login when an earlier session\'s end finishes', async () => {
        const tab = createTab(OWN);
        tab.session.read();
        tab.store(OTHER);
        await tab.session.pin(OTHER);

        await tab.session.end(OWN);

        expect(tab.session.readPinned()).toEqual(OTHER);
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
