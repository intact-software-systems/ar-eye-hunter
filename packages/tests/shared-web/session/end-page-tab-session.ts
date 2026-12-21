import type { BrowserTabSession } from '@shared-web/browser/session/browser-tab-session.ts';

/**
 * Each test's page starts as a fresh tab: the page's tab ends the session an earlier test left it running as, or
 * stopped it as, so it neither holds that session nor stays stopped (D1135). A file whose tests change the stored session
 * between them, as a new page would, calls it after each test.
 */
export async function endPageTabSession(): Promise<void> {
    const { browserTabSession } = await import('@shared-web/browser/session/browser-tab-session.ts');
    await endTabSession(browserTabSession);
}

/** The tab is unpinned in the same turn; only the release of its hold waits. */
export function endTabSession(tabSession: BrowserTabSession): Promise<void> {
    const pinned = tabSession.readPinned();
    return pinned ? tabSession.end(pinned) : Promise.resolve();
}
