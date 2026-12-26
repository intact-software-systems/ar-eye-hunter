import * as Playwright from '@playwright/test';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { NetworkImpairmentDatagramRelay } from '@shared-test/network-impairment/network-impairment-datagram-relay.ts';
import { RelayedPeerEndpoints } from '@shared-test/network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';

const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
} as const;
const AUTH_SESSION = {
    clientId: 'fixture-client',
    username: 'fixture-user',
    sessionId: 'fixture-session',
    accessToken: 'fixture-token',
    expiresAtEpochMs: 1
};
/**
 * What stands where the app would be: a page whose own script gathers a candidate of a peer connection as soon as
 * it runs, and shows the registered workbench the agent helper waits for only once it has gathered one. Chromium
 * can refuse the local description of a new connection, and a fresh one takes it (RTC2, D1310); after four refusals the
 * page tells the test why it gathers nothing.
 */
const APP_STAND_IN_PAGE = `<!doctype html><title>app stand-in</title><script>
    localStorage.setItem('auth.session', ${JSON.stringify(JSON.stringify(AUTH_SESSION))});
    const gather = async (earlierRefusals) => {
        const connection = new RTCPeerConnection();
        connection.createDataChannel('probe');
        connection.addEventListener('icecandidate', ({ candidate }) => {
            if (candidate !== null) {
                document.body.innerHTML = '<button role="tab" aria-selected="true">Advanced</button>' +
                    '<div id="panel-local-workbench"><div class="control-panel">registered</div></div>';
            }
        });
        try {
            await connection.setLocalDescription();
        }
        catch (refusal) {
            connection.close();
            await (earlierRefusals === 3
                ? fetch('/gathered-nothing', { method: 'POST', body: refusal.message })
                : gather(earlierRefusals + 1));
        }
    };
    void gather(0);
</script>`;

let browser: Playwright.Browser;
let appStandIn: Server;
const gatheredNothing = Promise.withResolvers<never>();

beforeAll(async () => {
    browser = await Playwright.chromium.launch({ headless: true });
    appStandIn = createServer(async (request, response) => {
        if (request.url === '/gathered-nothing') {
            gatheredNothing.reject(new Error(`The app stand-in gathered no candidate: ${await text(request)}`));
        }
        response.writeHead(200, { 'content-type': 'text/html' }).end(APP_STAND_IN_PAGE);
    });
    appStandIn.listen(0, '127.0.0.1');
    await once(appStandIn, 'listening');
});

afterAll(async () => {
    vi.unstubAllEnvs();
    await browser.close();
    await new Promise((resolve) => appStandIn.close(resolve));
});

describe('a full-stack agent context behind the datagram relay', () => {
    it('gives the ports its first page gathers the agent\'s role as owner, though the page gathers them as it loads', async () => {
        // The helpers read the app's address once, when they load.
        vi.stubEnv('VITE_RALLAR_SPA_BASE_URL', `http://127.0.0.1:${(appStandIn.address() as AddressInfo).port}`);
        const { openBrowserControlAgent, readFullStackConfig, toRelayedPeerConnections } = await import(
            '../../../tests/playwright/rallar-black-box/full-stack-helpers.ts'
        );
        const relay = NetworkImpairmentDatagramRelay.createDefault(UNIMPAIRED).fold(
            (issues) => {
                throw new Error(`An unimpaired datagram relay was refused: ${issues.join('; ')}`);
            },
            (created) => created
        );
        const endpoints = RelayedPeerEndpoints.createDefault(relay);
        const config = readFullStackConfig();

        const opening = openBrowserControlAgent({
            browser,
            config,
            user: config.userA,
            runId: 'relayed',
            agentId: 'agent',
            groupId: 'room',
            relayedPeerConnections: toRelayedPeerConnections('receiver', endpoints)
        });
        const opened = await Promise.race([opening, gatheredNothing.promise]);
        try {
            // The page showed its workbench after it gathered, so the registration is on its way or has arrived.
            await vi.waitFor(() => expect(endpoints.getStandIns().map(({ ownerLabel }) => ownerLabel)).toEqual(['receiver']));
            expect(endpoints.getStandInFailures()).toEqual([]);
        }
        finally {
            await opened.context.close();
            endpoints.close();
            await relay.close();
        }
    });
});
