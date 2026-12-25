import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import { AUTH_SESSION_STORAGE_KEY, type AuthSession } from '@shared/api/api-config.ts';
import { readSession } from '@shared/api/auth.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { readSharedLockHolds, type SharedLockHolds } from '@shared/web-locks/shared-lock-holds.ts';

import { isSameAuthSession, resolveTabSessionChange } from './resolve-tab-session-change.ts';

export namespace BrowserTabSession {
    export interface Input {
        /** The origin's stored session, which every tab reads and writes. */
        readonly readStoredSession: () => AuthSession | undefined;
        /** Undefined where the runtime has no Web Locks: no session then reads as held, so an ended session is purged. */
        readonly holds: SharedLockHolds | undefined;
    }

    /** `replaced`: another tab stored another session, or none, while this tab ran as `session`; it reads none since. */
    export type State =
        | { readonly kind: 'unpinned'; }
        | { readonly kind: 'pinned'; readonly session: AuthSession; }
        | { readonly kind: 'replaced'; readonly session: AuthSession; };
}

interface HeldSession {
    readonly sessionId: string;
    readonly release: () => Promise<void>;
}

/**
 * The session this tab runs as, its pin, against the session the origin stores. Every send-time read of the session
 * goes through `read`, which stops the tab once when the stored session is no longer its own user's, and follows the
 * same user's newer one (D1135). The pin is set by the tab's own login, and otherwise by a read while unpinned; only
 * its own login or end, or a follow, changes it. While pinned, the tab holds its session's shared Web Lock, so another
 * tab's login or end keeps the session's rows.
 */
export class BrowserTabSession {
    readonly #input: BrowserTabSession.Input;
    readonly #replaced = new SynchronousNotifications<AuthSession>((error) =>
        console.error('Error notifying a replaced Rallar tab session listener', error)
    );
    #state: BrowserTabSession.State = { kind: 'unpinned' };
    #held: HeldSession | undefined;
    #isStorageBlocked = false;
    /** The releases of the holds that later pins left behind, which a hold read waits for. */
    #earlierHoldsReleased: Promise<void> = Promise.resolve();

    constructor(input: BrowserTabSession.Input) {
        this.#input = input;
    }

    /**
     * The stored session while it is this tab's own; undefined once the tab stopped, and when none is stored. Throws
     * while the browser blocks the storage.
     */
    read(): AuthSession | undefined {
        const state = this.#state;
        if (state.kind === 'replaced') {
            return undefined;
        }
        const stored = this.#input.readStoredSession();
        if (state.kind === 'unpinned') {
            if (stored !== undefined) {
                this.pin(stored);
            }
            return stored;
        }
        const change = resolveTabSessionChange(state.session, stored);
        if (change.kind === 'stop') {
            this.#state = { kind: 'replaced', session: state.session };
            this.#replaced.publishLatest(state.session);
            return undefined;
        }
        if (change.kind === 'follow') {
            // Quiet, as ruled: no auth change; the old session's unsent rows are no longer sent.
            this.pin(change.session);
        }
        return stored;
    }

    /**
     * As `read`, and undefined while the browser blocks the storage: whether the tab may still send as its session cannot
     * be told then, and what only looks at the session, as a wait or a notice does, must still end. The pin stays, so the
     * tab goes on as its session once the storage can be read again. Reports a blocked storage once until then.
     */
    readUnlessBlocked(): AuthSession | undefined {
        try {
            const session = this.read();
            this.#isStorageBlocked = false;
            return session;
        }
        catch (error) {
            if (!this.#isStorageBlocked) {
                this.#isStorageBlocked = true;
                console.error('The stored Rallar session cannot be read', error);
            }
            return undefined;
        }
    }

    /** The session the tab runs as, or ran as before it stopped; undefined while unpinned. */
    readPinned(): AuthSession | undefined {
        return this.#state.kind === 'unpinned' ? undefined : this.#state.session;
    }

    isReplaced(): boolean {
        return this.#state.kind === 'replaced';
    }

    /**
     * The tab runs as `session` and holds it from this turn on, by its own login or by a follow, so a login's notice
     * stays in the same turn. A hold of another session is let go; `readHeld` waits for that release.
     */
    pin(session: AuthSession): void {
        this.#state = { kind: 'pinned', session };
        const earlier = this.#held;
        if (earlier?.sessionId === session.sessionId) {
            return;
        }
        const release = this.#input.holds?.startSharedHold(toAuthSessionHoldName(session.sessionId));
        this.#held = release === undefined ? undefined : { sessionId: session.sessionId, release };
        if (earlier) {
            this.#earlierHoldsReleased = this.#earlierHoldsReleased.then(() => earlier.release());
        }
    }

    /** The tab's own end of `session`: unpinned and the hold released, unless a later login pinned another. */
    async end(session: AuthSession): Promise<void> {
        const pinned = this.readPinned();
        if (pinned === undefined || !isSameAuthSession(pinned, session)) {
            return;
        }
        this.#state = { kind: 'unpinned' };
        const held = this.#held;
        this.#held = undefined;
        await held?.release();
    }

    /** Whether a tab of the origin holds the session; release this tab's own hold first to ask about the others. */
    async readHeld(sessionId: string): Promise<boolean> {
        await this.#earlierHoldsReleased;
        return await this.#input.holds?.readHeld(toAuthSessionHoldName(sessionId)) ?? false;
    }

    /** Called once, synchronously, with the session the tab ran as when it stops. */
    onReplaced(listener: (session: AuthSession) => void): RallarUnsubscribe {
        return this.#replaced.subscribe(listener).unsubscribe;
    }

    /** A `storage` event fires in the origin's other tabs only, so the send-time read stays the guarantee. */
    startStorageWatch(page: EventTarget): () => void {
        const changed = (event: Event): void => {
            const { key } = event as StorageEvent;
            if ((key === AUTH_SESSION_STORAGE_KEY || key === null) && this.#state.kind === 'pinned') {
                this.read();
            }
        };
        page.addEventListener('storage', changed);
        return () => page.removeEventListener('storage', changed);
    }
}

/** Rows are keyed by the session id alone (D120), so the hold is too. */
export function toAuthSessionHoldName(sessionId: string): string {
    return `rallar:auth-session-held:${sessionId}`;
}

/** The page's stored session, its Web Locks, and its `storage` events where the page has a window. */
export function createDefaultBrowserTabSession(): BrowserTabSession {
    const tabSession = new BrowserTabSession({ readStoredSession: () => readSession(), holds: readSharedLockHolds() });
    if (typeof window !== 'undefined') {
        tabSession.startStorageWatch(window);
    }
    return tabSession;
}

/** The page's one tab session, which every facade composed in the page reads its session through. */
export const browserTabSession = createDefaultBrowserTabSession();
