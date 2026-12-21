/**
 * Each test's page starts as a fresh tab: the page's tab ends the session an earlier test left it running as, or
 * stopped it as, so it neither holds that session nor stays stopped (D1135). A file whose tests change the stored session
 * between them, as a new page would, calls it after each test.
 */
export async function endPageTabSession(): Promise<void> {
    const { browserTabSession } = await import('@shared-web/browser/session/browser-tab-session.ts');
    const pinned = browserTabSession.readPinned();
    if (pinned) {
        await browserTabSession.end(pinned);
    }
}
