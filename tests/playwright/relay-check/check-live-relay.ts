import { chromium, type Page } from '@playwright/test';

import { gatherDropworks } from '../fifty-players/games/gather-dropworks.ts';

/** One selected connection of a page. It names the relay's host, and no address or credential. */
interface RelayedPair {
    readonly local: string | undefined;
    readonly remote: string | undefined;
    readonly relayHost: string | undefined;
    readonly relayProtocol: string | undefined;
    readonly bytesSent: number;
    readonly bytesReceived: number;
}

declare global {
    interface Window {
        __relayCheck: { readonly peers: RTCPeerConnection[]; readonly offeredHosts: string[]; };
    }
}

/** Makes every connection of the page relay-only, so that one that opens has passed through a TURN server. */
function installRelayOnly(): void {
    const peers: RTCPeerConnection[] = [];
    const offeredHosts: string[] = [];
    window.__relayCheck = { peers, offeredHosts };
    const PagePeerConnection = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends PagePeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super({ ...configuration, iceTransportPolicy: 'relay' });
            peers.push(this);
            for (const server of configuration?.iceServers ?? []) {
                offeredHosts.push(...[server.urls].flat());
            }
        }
    };
}

async function readPairs(page: Page): Promise<{ readonly offered: string[]; readonly pairs: RelayedPair[]; }> {
    return await page.evaluate(async () => {
        const pairs: RelayedPair[] = [];
        for (const peer of window.__relayCheck.peers) {
            const stats = await peer.getStats();
            stats.forEach((transport) => {
                const pair = transport.type === 'transport' && stats.get(transport.selectedCandidatePairId);
                if (!pair) {
                    return;
                }
                const local = stats.get(pair.localCandidateId);
                pairs.push({
                    local: local?.candidateType,
                    remote: stats.get(pair.remoteCandidateId)?.candidateType,
                    relayHost: local?.url,
                    relayProtocol: local?.relayProtocol,
                    bytesSent: pair.bytesSent,
                    bytesReceived: pair.bytesReceived
                });
            });
        }
        return { offered: [...new Set(window.__relayCheck.offeredHosts)], pairs };
    });
}

const expectedHost = process.argv[2];
const browser = await chromium.launch();
try {
    const openPlayerPage = async (): Promise<Page> => {
        const context = await browser.newContext({ baseURL: 'https://dropworks.rallar.app' });
        await context.addInitScript(installRelayOnly);
        return await context.newPage();
    };
    const pages: readonly [Page, Page] = [await openPlayerPage(), await openPlayerPage()];
    await gatherDropworks({ pages, accountInvitationCode: null });
    await pages[0].waitForTimeout(20_000);
    const results = await Promise.all(pages.map(readPairs));
    console.log(JSON.stringify(results, null, 2));
    const relayed = results.every(({ pairs }) =>
        pairs.some((pair) =>
            pair.local === 'relay' && pair.bytesReceived > 0 && pair.relayHost?.includes(expectedHost) === true
        )
    );
    console.log(relayed ? `Relayed through ${expectedHost}.` : `NOT relayed through ${expectedHost}.`);
    process.exitCode = relayed ? 0 : 1;
}
finally {
    await browser.close();
}
