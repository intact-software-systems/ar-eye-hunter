import type { Page } from '@playwright/test';

import type { CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { openInvitation } from '../guest-lobby.ts';

export async function readNextOffer(page: Page): Promise<CourtAlertMessage> {
    const response = await page.waitForResponse(async (response) =>
        response.url().endsWith('/event') && response.ok() && !!(await response.json())?.offer
    );
    const { lobby, offer } = await response.json();
    return {
        type: 'rallar-court-ready',
        lobby,
        offerRevision: offer.offerRevision,
        tag: crypto.randomUUID().replaceAll('-', '')
    };
}

export async function launchAlert(page: Page, message: CourtAlertMessage) {
    const target = new URL('/', page.url());
    target.hash = new URLSearchParams({ courtAlert: JSON.stringify(message) }).toString();
    const returning = await page.context().newPage();
    await page.close();
    await openInvitation(returning, target.href);
    return returning;
}
