import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';

/**
 * The link that the players share: the app's page for viewers, with the viewing id after `#`, which no browser sends to
 * the page's host. The page's query is left out, because it may name the room. Undefined for an id that cannot be one.
 */
export function toRoomViewingLink(page: string, viewingId: string): string | undefined {
    const url = new URL(page);
    url.search = '';
    url.hash = viewingId;
    return toRoomViewingId(url.href) === viewingId ? url.href : undefined;
}

/** The viewing id in a page's address. Undefined when there is none or it cannot be one. */
export function toRoomViewingId(address: string): string | undefined {
    const viewingId = new URL(address).hash.slice(1);
    return validateRallarRouteId(viewingId).ok ? viewingId : undefined;
}
