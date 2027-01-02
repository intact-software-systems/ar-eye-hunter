import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';

/**
 * The app's page for viewers, from an address or a path. Throws for one with a query or a part after `#`: the link carries
 * the viewing id alone, so it would open another page, and a query may name the room.
 */
export function toViewerPage(viewerPage: string, base: string): URL {
    const page = new URL(viewerPage, base);
    if (page.search || page.hash) {
        throw new TypeError('viewerPage must have neither a query nor a part after #');
    }
    return page;
}

/**
 * The link that the players share: the page from `toViewerPage`, with the viewing id after `#`, which no browser sends to
 * the page's host. Undefined for an id that cannot be one.
 */
export function toRoomViewingLink(page: URL, viewingId: string): string | undefined {
    const link = new URL(`#${viewingId}`, page).href;
    return toRoomViewingId(link) === viewingId ? link : undefined;
}

/** The viewing id in a page's address. Undefined when there is none or it cannot be one. */
export function toRoomViewingId(address: string): string | undefined {
    const viewingId = new URL(address).hash.slice(1);
    return validateRallarRouteId(viewingId).ok ? viewingId : undefined;
}
