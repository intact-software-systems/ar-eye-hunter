import * as Playwright from '@playwright/test';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { NetworkImpairmentDatagramRelay } from '@shared-test/network-impairment/network-impairment-datagram-relay.ts';
import { RelayedPeerEndpoints } from '@shared-test/network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';

import {
    openBrowserControlAgent,
    readFullStackConfig,
    toRelayedPeerConnections,
    type OpenBrowserControlAgentInput
} from '../../../tests/playwright/rallar-black-box/full-stack-helpers.ts';

const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
} as const;
const NAVIGATION_REFUSED = new Error('The test stops the agent at its first navigation.');

let browser: Playwright.Browser;
const openRelays: NetworkImpairmentDatagramRelay[] = [];

beforeAll(async () => {
    browser = await Playwright.chromium.launch({ headless: true });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(browser.contexts().map((context) => context.close()));
    await Promise.all(openRelays.splice(0).map((relay) => relay.close()));
});

afterAll(async () => {
    await browser.close();
});

function createPeerEndpoints(): RelayedPeerEndpoints {
    const relay = NetworkImpairmentDatagramRelay.createDefault(UNIMPAIRED).right;
    if (relay === undefined) {
        throw new Error('An unimpaired datagram relay was refused.');
    }
    openRelays.push(relay);
    return RelayedPeerEndpoints.createDefault(relay);
}

/** Resolves once the page's own peer connection has gathered its first candidate, as a product page's would. */
async function gatherFirstCandidate(): Promise<void> {
    const connection = new RTCPeerConnection();
    connection.createDataChannel('probe');
    const gathered = new Promise<void>((resolve) => {
        connection.addEventListener('icecandidate', ({ candidate }) => {
            if (candidate !== null) {
                resolve();
            }
        });
    });
    await connection.setLocalDescription(await connection.createOffer());
    await gathered;
}

/**
 * Opens the agent as the lane does and stops it at its first navigation, after the first page of its new context
 * has gathered a candidate of a peer connection.
 */
async function openAgentUntilNavigation(
    relayedPeerConnections: OpenBrowserControlAgentInput['relayedPeerConnections']
): Promise<void> {
    const createContext = browser.newContext.bind(browser);
    vi.spyOn(browser, 'newContext').mockImplementationOnce(async (options) => {
        const context = await createContext(options);
        context.on('page', (page) =>
            vi.spyOn(page, 'goto').mockImplementationOnce(async () => {
                await page.evaluate(gatherFirstCandidate);
                throw NAVIGATION_REFUSED;
            }));
        return context;
    });
    const config = readFullStackConfig();
    await expect(openBrowserControlAgent({
        browser,
        config,
        user: config.userA,
        runId: 'relayed',
        agentId: 'agent',
        groupId: 'room',
        relayedPeerConnections
    })).rejects.toBe(NAVIGATION_REFUSED);
}

describe('a full-stack agent context behind the datagram relay', () => {
    it('registers the ports of its first page under the role, before the page loads the app', async () => {
        const endpoints = createPeerEndpoints();

        await openAgentUntilNavigation(toRelayedPeerConnections('receiver', endpoints));

        await vi.waitFor(() =>
            expect(endpoints.getStandIns()).toEqual([
                { realHost: '127.0.0.1', realPort: expect.any(Number), endpointName: 'receiver/pc1/c1', standInPort: expect.any(Number) }
            ])
        );
        expect(endpoints.getStandInFailures()).toEqual([]);
    });

    it('leaves the peer connections of an agent opened without endpoints alone', async () => {
        const endpoints = createPeerEndpoints();

        await openAgentUntilNavigation(toRelayedPeerConnections('receiver', undefined));

        expect(endpoints.getStandIns()).toEqual([]);
    });
});
