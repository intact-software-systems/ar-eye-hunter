import { rallar } from '@shared-web/browser/rallar.ts';

import type { EdgeTrialRoomView } from '../edge-trial-contract.ts';

const LOOK_EVERY_MS = 500;

/** Notes how this page sees the room each time that view changes, so a page the room forgets can be told afterwards. */
export function observeRoomViews(countOpenSockets: () => number): readonly EdgeTrialRoomView[] {
    const views: EdgeTrialRoomView[] = [];
    let last = '';
    setInterval(() => {
        const view = readRoomView(countOpenSockets());
        const text = JSON.stringify(view);
        if (text !== last) {
            last = text;
            views.push({ ...view, atMs: Date.now() });
        }
    }, LOOK_EVERY_MS);
    return views;
}

function readRoomView(openSockets: number): Omit<EdgeTrialRoomView, 'atMs'> {
    const overlay = rallar.rooms.formation().status()?.accepted?.overlay;
    return {
        openSockets,
        listedSessionIds: (rallar.rooms.current()?.activeSessions ?? []).map(({ sessionId }) => sessionId).toSorted(),
        neighbourIds: rallar.rtc.activePeerIds().toSorted(),
        layoutVersion: overlay?.overlayVersion,
        nextHopIds: overlay?.nextHopSessionIds.toSorted() ?? []
    };
}
