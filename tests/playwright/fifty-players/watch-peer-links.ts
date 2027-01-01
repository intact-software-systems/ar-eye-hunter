import type { Page } from '@playwright/test';

import type { PeerLinkRecord } from './machine-run.ts';
import { settleWithin } from './settle-within.ts';

const ANSWERED_WITHIN_MS = 10_000;

interface WatchedLink {
    readonly connection: RTCPeerConnection;
    readonly createdAtMs: number;
    openedAfterMs: number | null;
}

interface WatchedWindow extends Window {
    fiftyPlayersLinks?: WatchedLink[];
}

/** Follows every link the page opens straight to another player's page. A page that loads again starts a new list. */
export async function watchPeerLinks(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const links: WatchedLink[] = [];
        (window as WatchedWindow).fiftyPlayersLinks = links;
        window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(configuration?: RTCConfiguration) {
                super(configuration);
                const link: WatchedLink = { connection: this, createdAtMs: performance.now(), openedAfterMs: null };
                links.push(link);
                this.addEventListener('connectionstatechange', () => {
                    if (this.connectionState === 'connected') {
                        link.openedAfterMs ??= Math.round(performance.now() - link.createdAtMs);
                    }
                });
            }
        };
    });
}

/** The links of the page as they are now, or null when the page does not answer. It names no address. */
export async function readPeerLinks(page: Page): Promise<readonly PeerLinkRecord[] | null> {
    const reading = page.evaluate(() => {
        const readKinds = (description: RTCSessionDescription | null): readonly string[] =>
            [...(description?.sdp ?? '').matchAll(/^a=candidate:.* typ (\w+)/gmu)].map(([, kind]) => kind);
        return ((window as WatchedWindow).fiftyPlayersLinks ?? []).map(({ connection, openedAfterMs }) => ({
            state: connection.connectionState,
            signalingState: connection.signalingState,
            openedAfterMs,
            ownCandidates: readKinds(connection.localDescription),
            otherCandidates: readKinds(connection.remoteDescription)
        }));
    });
    try {
        return await settleWithin(reading, ANSWERED_WITHIN_MS, 'tell its links');
    }
    catch {
        return null;
    }
}
