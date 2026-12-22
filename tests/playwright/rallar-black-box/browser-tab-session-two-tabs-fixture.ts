import {
    createDefaultBrowserTabSession,
    type BrowserTabSession
} from '../../../packages/shared-web/browser/session/browser-tab-session.ts';
import type { AuthSession } from '../../../packages/shared/api/api-config.ts';
import { writeSession } from '../../../packages/shared/api/auth.ts';

/** What a tab states of its session without reading the stored one, so only a `storage` event can have changed it. */
export interface WatchedTabSession {
    readonly pinnedSessionId: string | undefined;
    readonly isReplaced: boolean;
    /** The session ids the tab told its listener it stopped as. */
    readonly replacedSessionIds: readonly string[];
}

interface ProbeWindow {
    tabSession?: BrowserTabSession;
    replacedSessionIds?: string[];
}

const probeWindow = globalThis as ProbeWindow;

/** The tab's own login, in the order production takes: the origin's stored session first, then the tab's pin. */
export async function logInAsTabSession(session: AuthSession): Promise<void> {
    writeSession(session);
    await requireTabSession().pin(session);
}

export function readWatchedTabSession(): WatchedTabSession {
    const tabSession = requireTabSession();
    return {
        pinnedSessionId: tabSession.readPinned()?.sessionId,
        isReplaced: tabSession.isReplaced(),
        replacedSessionIds: probeWindow.replacedSessionIds ?? []
    };
}

/** The send-time read. */
export function readTabSessionId(): string | undefined {
    return requireTabSession().read()?.sessionId;
}

export async function readTabSessionHeld(sessionId: string): Promise<boolean> {
    return await requireTabSession().readHeld(sessionId);
}

/** The page's tab session as production composes it: the origin's storage, its Web Locks and its `storage` events. */
function requireTabSession(): BrowserTabSession {
    if (probeWindow.tabSession === undefined) {
        const replacedSessionIds: string[] = [];
        probeWindow.replacedSessionIds = replacedSessionIds;
        probeWindow.tabSession = createDefaultBrowserTabSession();
        probeWindow.tabSession.onReplaced((session) => replacedSessionIds.push(session.sessionId));
    }
    return probeWindow.tabSession;
}
