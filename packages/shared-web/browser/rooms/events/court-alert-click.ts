import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeCourtAlertMessage, type CourtAlertMessage } from '@shared/api/room-events/court-alert-message.ts';

import { courtAlertLaunchUrl } from './court-alert-notification.ts';
import { openAlertWindow, type AlertClickBrowser, type AlertClickStorage } from './open-alert-window.ts';

export const COURT_ALERT_OPENED = 'rallar:court-alert-opened';

interface CourtAlertClickInput extends AlertClickBrowser {
    readonly message: CourtAlertMessage;
}

const clickCacheName = 'rallar.court-alert-clicks';

export async function openCourtAlertClick(input: CourtAlertClickInput): Promise<void> {
    const message = decodeCourtAlertMessage(input.message);
    await openAlertWindow(input, {
        target: courtAlertLaunchUrl(input.scope, message),
        signal: COURT_ALERT_OPENED,
        store: (storage) => writeCourtAlertClick(storage, input.scope, message)
    });
}

export async function readCourtAlertClick(
    storage: AlertClickStorage,
    scope: string,
    lobby: GroupRef
): Promise<CourtAlertMessage | null> {
    const cache = await storage.open(clickCacheName);
    const eventKey = eventClickKey(scope, lobby);
    const tag = await (await cache.match(eventKey))?.text();
    if (!tag) {
        return null;
    }
    const response = await cache.match(offerClickKey(eventKey, tag));
    return response ? decodeCourtAlertMessage(await response.json()) : null;
}

/** Dismiss only the original hint after the player takes an explicit action on the recovered private view. */
export async function clearCourtAlertClick(
    storage: AlertClickStorage,
    scope: string,
    message: CourtAlertMessage
): Promise<void> {
    const cache = await storage.open(clickCacheName);
    await cache.delete(offerClickKey(eventClickKey(scope, message.lobby), message.tag));
}

function eventClickKey(scope: string, lobby: GroupRef): URL {
    const key = new URL('.rallar-court-click', scope);
    key.search = new URLSearchParams({
        app: lobby.applicationId,
        workspace: lobby.workspaceId,
        room: lobby.groupId
    }).toString();
    return key;
}

function offerClickKey(event: URL, tag: string): URL {
    const offer = new URL(event);
    offer.searchParams.set('offer', tag);
    return offer;
}

async function writeCourtAlertClick(
    storage: AlertClickStorage,
    scope: string,
    message: CourtAlertMessage
): Promise<void> {
    const cache = await storage.open(clickCacheName);
    const eventKey = eventClickKey(scope, message.lobby);
    const previous = await (await cache.match(eventKey))?.text();
    await cache.put(offerClickKey(eventKey, message.tag), Response.json(message));
    await cache.put(eventKey, new Response(message.tag));
    if (previous && previous !== message.tag) {
        await cache.delete(offerClickKey(eventKey, previous));
    }
}
