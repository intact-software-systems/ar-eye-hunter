import { expect, type Page, type Request } from '@playwright/test';

export const socialViewReadPath = /^\/api\/(friends|parties|matchmaking)\/apps\//;

export async function assertIdleViewReads(
    page: Page,
    view: 'social' | 'sessions' | 'tournaments' | 'moves' | 'guest-booking' | 'guest-event'
): Promise<void> {
    const reads: string[] = [];
    const record = (request: Request): void => {
        const path = new URL(request.url()).pathname;
        if (view === 'guest-event') {
            if (path.endsWith('/event/guest/status') || (request.method() === 'GET' && path.endsWith('/event'))) reads.push(path);
            return;
        }
        const matches = view === 'guest-booking'
            ? path.endsWith('/session/guest/preview')
            : view === 'moves'
            ? /^\/api\/state\/apps\/[^/]+\/workspaces\/[^/]+\/group-moves$/.test(path)
            : view === 'tournaments'
            ? /^\/api\/tournaments\/apps\//.test(path)
            : view === 'social'
            ? socialViewReadPath.test(path)
            : /^\/api\/state\/apps\/[^/]+\/workspaces\/[^/]+\/(group-sessions|groups\/[^/]+\/session)$/.test(path);
        if (request.method() === (view === 'guest-booking' ? 'POST' : 'GET') && matches) {
            reads.push(new URL(request.url()).pathname);
        }
    };
    page.on('request', record);
    try {
        // Observe longer than the removed repeat interval, with no state-changing actions during this window.
        await page.waitForTimeout(
            view === 'moves' ? 17000 : view === 'tournaments' ? 32000 : view === 'social' ? 2200 : 6200
        );
        expect(reads, `idle ${view} views must wait for server changes rather than poll`).toEqual([]);
    }
    finally {
        page.off('request', record);
    }
}
