import { expect, type Page } from '@playwright/test';

/** Drive timer deadlines and cached expiry while measurements and rendering share the live browser's time. */
export async function installRoomCacheClock(page: Page): Promise<void> {
    await page.context().addInitScript(() => {
        const elapsed = window.performance;
        const requestFrame = window.requestAnimationFrame.bind(window);
        const cancelFrame = window.cancelAnimationFrame.bind(window);
        document.addEventListener('room-cache-clock-installed', () => {
            Object.defineProperty(window, 'performance', { configurable: true, value: elapsed });
            window.requestAnimationFrame = requestFrame;
            window.cancelAnimationFrame = cancelFrame;
        }, { once: true });
    });
    await page.clock.install();
    await page.addInitScript(() => document.dispatchEvent(new Event('room-cache-clock-installed')));
}

/** Longer than a cached room snapshot lives, shorter than the server's lease for the page's session. */
export const PAGE_STALL_MS = 65_000;

/**
 * The page stands still, as behind a dialog, and its overdue timer callbacks run once it goes on. A stall in real time,
 * because every clock of the page and the server's then pass alike; setting only the page's date forward is a device
 * that slept, which ends the connection.
 */
export async function stallPageUntilRoomSnapshotsExpire(page: Page): Promise<void> {
    await page.evaluate((stallMs) => {
        const endsAtMs = performance.now() + stallMs;
        while (performance.now() < endsAtMs);
    }, PAGE_STALL_MS);
}

/** Verify the next heartbeat recovers expired snapshots without another admission. */
export async function renewRoomAfterDelayedCallbacks(page: Page, roomLink: string): Promise<void> {
    const fields = new URLSearchParams(new URL(roomLink).hash.slice('#rallar-room?'.length));
    const applicationId = fields.get('applicationId');
    const workspaceId = fields.get('workspaceId');
    const groupId = fields.get('groupId');
    if (!applicationId || !workspaceId || !groupId) {
        throw new Error('The created room must provide a complete scoped share link.');
    }
    const groupsPath = `/api/state/apps/${applicationId}/workspaces/${workspaceId}/groups`;
    const groupPath = `${groupsPath}/${groupId}`;
    const writes: string[] = [];
    page.on('request', (request) => {
        if (request.method() !== 'GET' && request.url().includes(groupPath)) {
            writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
        }
    });
    const recovery = page.waitForResponse(
        (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === groupsPath,
        { timeout: 2 * PAGE_STALL_MS }
    );
    const renewal = page.waitForResponse(
        (response) =>
            response.request().method() === 'POST' && response.url().includes(`${groupPath}/sessions/`) &&
            response.url().includes('/heartbeat/requests/'),
        { timeout: 2 * PAGE_STALL_MS }
    );
    await stallPageUntilRoomSnapshotsExpire(page);
    const [recovered, renewed] = await Promise.all([recovery, renewal]);
    expect(recovered.ok()).toBe(true);
    expect(renewed.ok()).toBe(true);
    expect(writes.filter((write) => /\/join\/|PUT .*\/sessions\//.test(write))).toEqual([]);
}
