import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { EDGE_TRIAL_GLOBAL } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { SimulatedNetwork } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-network.ts';
import { openSimulatedPage } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-page.ts';
import { SimulatedPeerNetwork } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-peer-connection.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

const API = 'http://api.simulated/api';
const GROUP = `${API}/state/apps/a/workspaces/w/groups/trial`;

/** When the server gets a request that the page makes at once, in ms from then. */
async function measureRequest(url: string): Promise<number> {
    const clock = new VirtualClock(0);
    const network = new SimulatedNetwork(clock);
    let receivedAtMs = NaN;
    const { page } = openSimulatedPage({
        name: 'p1',
        seed: 1,
        clock,
        network,
        peers: new SimulatedPeerNetwork(network, { descriptionMs: 1, handshakeMs: 5, remoteCloseMs: 3 }),
        server: {
            fetch: async () => {
                receivedAtMs = clock.nowMs();
                return new Response('{}');
            },
            upgrade: async () => false
        },
        programs: {
            page: (global) =>
                Reflect.set(global as object, EDGE_TRIAL_GLOBAL, {
                    readLinkPorts: async () => await (Reflect.get(global as object, 'fetch') as typeof fetch)(url)
                }),
            database: () => ({ IDBFactory, IDBKeyRange })
        }
    });
    await clock.runUntilSettled(page.readLinkPorts(''), 1_000);
    return receivedAtMs;
}

describe('a simulated page', () => {
    it.each([
        ['its presence, after it has built up the room', `${GROUP}/sessions/session-1/requests/1`, 180],
        ['the addresses for its links', `${API}/webrtc/ice`, 98],
        ['the room as it is, for which it needs no work', GROUP, 0]
    ])('works as long as the browser runs measured before it asks the server for %s', async (_what, url, workMs) => {
        expect(await measureRequest(url)).toBeCloseTo(workMs, -1);
    });
});
