import type { Page } from '@playwright/test';

import type { PeerLinkRecord } from './machine-run.ts';
import { settleWithin } from './settle-within.ts';

const ANSWERED_WITHIN_MS = 10_000;

interface WatchedLink {
    readonly connection: RTCPeerConnection;
    readonly createdAtMs: number;
    openedAfterMs: number | null;
    readonly offeredCandidates: string[];
    readonly receivedCandidates: string[];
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
            readonly #link: WatchedLink = {
                connection: this,
                createdAtMs: performance.now(),
                openedAfterMs: null,
                offeredCandidates: [],
                receivedCandidates: []
            };

            constructor(configuration?: RTCConfiguration) {
                super(configuration);
                links.push(this.#link);
                this.addEventListener('icecandidate', ({ candidate }) => {
                    if (candidate?.type) {
                        this.#link.offeredCandidates.push(candidate.type);
                    }
                });
                this.addEventListener('connectionstatechange', () => {
                    if (this.connectionState === 'connected') {
                        this.#link.openedAfterMs ??= Math.round(performance.now() - this.#link.createdAtMs);
                    }
                });
            }

            override async addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void> {
                if (candidate?.candidate) {
                    this.#link.receivedCandidates.push(new RTCIceCandidate(candidate).type ?? 'unknown');
                }
                await super.addIceCandidate(candidate);
            }
        };
    });
}

/** The links of the page as they are now, or null when the page does not answer. It names no address. */
export async function readPeerLinks(page: Page): Promise<readonly PeerLinkRecord[] | null> {
    try {
        const reading = page.evaluate(() =>
            ((window as WatchedWindow).fiftyPlayersLinks ?? []).map((link) => ({
                state: link.connection.connectionState,
                signalingState: link.connection.signalingState,
                openedAfterMs: link.openedAfterMs,
                offeredCandidates: link.offeredCandidates,
                receivedCandidates: link.receivedCandidates
            }))
        );
        return await settleWithin(reading, ANSWERED_WITHIN_MS, 'tell its links');
    }
    catch {
        return null;
    }
}
