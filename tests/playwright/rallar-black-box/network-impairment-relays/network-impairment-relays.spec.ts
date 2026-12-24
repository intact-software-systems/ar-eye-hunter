import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { networkInterfaces } from 'node:os';

import { createNetworkImpairmentLink } from '../../../../packages/shared-test/network-impairment/create-network-impairment-link.ts';
import { computeNetworkImpairmentLinkSeed } from '../../../../packages/shared-test/network-impairment/network-impairment-relay-links.ts';
import type { NetworkImpairment } from '../../../../packages/shared-test/network-impairment/network-impairment.ts';
import {
    measureEchoRoundTripMs,
    openRelayedEchoSocket,
    sendEchoBulk,
    type EchoBulkOutcome,
    type RelayedEchoSocket
} from './open-relayed-echo-socket.ts';
import {
    measurePeerRoundTripMs,
    openRelayedPeerPair,
    PEER_BULK_BYTE_MODULUS,
    PEER_BULK_CHUNK_BYTES,
    readSelectedCandidatePair,
    sendPeerBulk,
    sendPeerNumbers,
    type RelayedPeerPair
} from './open-relayed-peer-pair.ts';

/**
 * The proof that the two network impairment relays impair what a real Chromium sends, and stop when the
 * impairment is replaced. It loads no product code and needs no server of the repository: the peers are blank
 * pages that the test signals itself, and the WebSocket server is an echo started here.
 */

const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 20_261_224
};
const LATENCY_MS = 100;
const DELAYED: NetworkImpairment = { ...UNIMPAIRED, latencyMs: LATENCY_MS };
const LOSSY: NetworkImpairment = { ...UNIMPAIRED, lossRatio: 0.1 };
const ROUND_TRIP_COUNT = 5;
const LOOPBACK_ADDRESS = '127.0.0.1';
/** The IPv4 addresses of this machine other than the loopback address. */
const INTERFACE_ADDRESSES = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => address.address);

const openPairs: RelayedPeerPair[] = [];
const openEchoSockets: RelayedEchoSocket[] = [];

async function openPair(browser: Browser, contextOptions: BrowserContextOptions): Promise<RelayedPeerPair> {
    const pair = await openRelayedPeerPair(browser, UNIMPAIRED, contextOptions);
    openPairs.push(pair);
    return pair;
}

async function openEchoSocket(page: Page): Promise<RelayedEchoSocket> {
    const echoSocket = await openRelayedEchoSocket(page, UNIMPAIRED);
    openEchoSockets.push(echoSocket);
    return echoSocket;
}

/** Several round trips one after another; the least of them is what the path adds, without a machine's stalls. */
async function measureRoundTripsMs(measureRoundTripMs: () => Promise<number>): Promise<readonly number[]> {
    const roundTripsMs: number[] = [];
    for (let measured = 0; measured < ROUND_TRIP_COUNT; measured += 1) {
        roundTripsMs.push(await measureRoundTripMs());
    }
    return roundTripsMs;
}

/** The name of the endpoint whose stand-in a peer connection settled on as its remote candidate. */
async function readSelectedRemoteEndpointName(
    pair: RelayedPeerPair,
    peer: 'alice' | 'bob'
): Promise<string | undefined> {
    const selected = await readSelectedCandidatePair(pair[peer]);
    expect(selected.remoteAddress).toBe(LOOPBACK_ADDRESS);
    return pair.endpoints.getStandIns().find((standIn) => standIn.standInPort === selected.remotePort)?.endpointName;
}

/**
 * How many of the first `offeredUnits` packets of a link the seed loses. The schedule is asked directly, through
 * none of the relay's sockets or bookkeeping, so it is what any run with this seed loses of that many packets.
 */
function computeScheduledLossUnits(impairment: NetworkImpairment, linkName: string, offeredUnits: number): number {
    const link = createNetworkImpairmentLink({
        kind: 'datagram',
        impairment: { ...impairment, seed: computeNetworkImpairmentLinkSeed(impairment.seed, linkName) }
    }).right;
    return Array.from(
        { length: offeredUnits },
        (_unused, unit) => link?.scheduleUnit({ sizeBytes: 1, arrivalMs: unit })
    )
        .filter((decision) => decision?.kind === 'drop')
        .length;
}

function toNumbersBelow(count: number): readonly number[] {
    return Array.from({ length: count }, (_unused, number) => number);
}

/**
 * The bytes a second the page's buffer lost over the last two thirds of the time it held any. The first third is
 * left out: in it the browser and the socket buffers between the page and the relay fill at any rate.
 */
function computeBufferDrainBytesPerSecond(outcome: EchoBulkOutcome): number {
    const buffered = outcome.bufferedSamples.filter((sample) => sample.bufferedAmount > 0);
    const last = buffered[buffered.length - 1];
    const first = buffered.find((sample) => sample.atMs >= last.atMs / 3) ?? last;
    return ((first.bufferedAmount - last.bufferedAmount) * 1000) / (last.atMs - first.atMs);
}

test.afterEach(async () => {
    await Promise.all(openPairs.splice(0).map((pair) => pair.close()));
    await Promise.all(openEchoSockets.splice(0).map((echoSocket) => echoSocket.close()));
});

test.describe('WebRTC between two pages through the datagram relay', () => {
    test('connects each page to the other\'s stand-in alone and delays a round trip by the latency each way', async ({ browser }) => {
        const pair = await openPair(browser, {});

        const aliceRemoteName = await readSelectedRemoteEndpointName(pair, 'alice');
        const bobRemoteName = await readSelectedRemoteEndpointName(pair, 'bob');
        const unimpairedRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));
        pair.relay.setImpairment(DELAYED);
        const delayedRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));
        const delayedCounts = pair.relay.getCounts().byLinkName;
        pair.relay.setImpairment(UNIMPAIRED);
        const restoredRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));

        expect(pair.endpoints.getStandInFailures()).toEqual([]);
        expect(aliceRemoteName).toMatch(/^bob\/pc1\/c\d+$/u);
        expect(bobRemoteName).toMatch(/^alice\/pc1\/c\d+$/u);
        expect(delayedCounts.get(`${bobRemoteName}>${aliceRemoteName}`)?.released.units).toBeGreaterThan(0);
        expect(delayedCounts.get(`${aliceRemoteName}>${bobRemoteName}`)?.released.units).toBeGreaterThan(0);
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(LATENCY_MS / 2);
        // The relay never passes a packet on before its time, so no round trip is shorter, whatever the machine does.
        expect(Math.min(...delayedRoundTripsMs)).toBeGreaterThanOrEqual(2 * LATENCY_MS);
        expect(Math.min(...restoredRoundTripsMs)).toBeLessThan(LATENCY_MS / 2);
    });

    test('loses unreliable messages by the seed while the reliable channel delivers every one, and none once replaced', async ({ browser }) => {
        // Under loss the reliable channel waits out a retransmission timer for each packet lost, and longer for
        // one lost again, so this test usually takes two seconds and now and then many more.
        test.setTimeout(60_000);
        const unreliableCount = 400;
        const reliableCount = 100;
        const pair = await openPair(browser, {});

        const unimpaired = await sendPeerNumbers(pair.alice, 'unreliable', unreliableCount);
        pair.relay.setImpairment(LOSSY);
        const lossyUnreliable = await sendPeerNumbers(pair.alice, 'unreliable', unreliableCount);
        const lossyReliable = await sendPeerNumbers(pair.alice, 'reliable', reliableCount);
        const lossyCounts = pair.relay.getCounts();
        pair.relay.setImpairment(UNIMPAIRED);
        const restored = await sendPeerNumbers(pair.alice, 'unreliable', unreliableCount);
        const restoredCounts = pair.relay.getCounts();

        expect(unimpaired.unreliableNumbers.toSorted((left, right) => left - right)).toEqual(
            toNumbersBelow(unreliableCount)
        );
        // SCTP puts several messages in a packet and the relay loses packets, so the share of messages lost is
        // not the loss ratio; some are lost and most arrive, each at most once.
        expect(lossyUnreliable.unreliableNumbers.length).toBeLessThan(unreliableCount);
        expect(lossyUnreliable.unreliableNumbers.length).toBeGreaterThan(unreliableCount / 2);
        expect(new Set(lossyUnreliable.unreliableNumbers).size).toBe(lossyUnreliable.unreliableNumbers.length);
        expect(lossyReliable.reliableNumbers).toEqual(toNumbersBelow(reliableCount));
        // How many packets a run sends is the browser's affair; which of that many each link loses is the seed's.
        expect(lossyCounts.total.lost.units).toBeGreaterThan(0);
        for (const [linkName, counts] of lossyCounts.byLinkName) {
            expect(counts.lost.units, linkName).toBe(computeScheduledLossUnits(LOSSY, linkName, counts.offered.units));
        }
        expect(restored.unreliableNumbers.toSorted((left, right) => left - right)).toEqual(
            toNumbersBelow(unreliableCount)
        );
        expect(restoredCounts.total.lost.units).toBe(0);
    });

    test('keeps a large reliable send in the sender\'s buffer for as long as the bandwidth cap takes to carry it', async ({ browser }) => {
        const bytesPerSecond = 125_000;
        const chunkCount = 32;
        const totalBytes = chunkCount * PEER_BULK_CHUNK_BYTES;
        const chunkByteSum = toNumbersBelow(PEER_BULK_CHUNK_BYTES).reduce(
            (sum, index) => sum + (index % PEER_BULK_BYTE_MODULUS),
            0
        );
        const capMs = (totalBytes * 1000) / bytesPerSecond;
        const pair = await openPair(browser, {});

        // A path's queue is short: the relay drops what would wait longer, and SCTP slows to the cap.
        pair.relay.setImpairment({ ...UNIMPAIRED, bytesPerSecond, queueLimitMs: 200 });
        const capped = await sendPeerBulk(pair.alice, totalBytes);
        pair.relay.setImpairment(UNIMPAIRED);
        const restored = await sendPeerBulk(pair.alice, totalBytes);

        expect(capped.peakBufferedAmount).toBeGreaterThanOrEqual(totalBytes);
        // The last byte cannot leave a path of this rate sooner, whatever the machine does.
        expect(capped.deliveredAfterMs).toBeGreaterThanOrEqual(capMs);
        // SCTP takes a message out of the buffer when it first sends it, so the buffer empties a window and the
        // relay's short queue ahead of the cap; half the time leaves both a wide margin.
        expect(capped.bufferedForMs).toBeGreaterThanOrEqual(capMs / 2);
        expect(capped.deliveredAfterMs).toBeLessThan(5 * capMs);
        expect(capped.receipt).toMatchObject({ bulkBytes: totalBytes, bulkByteSum: chunkCount * chunkByteSum });
        expect(restored.deliveredAfterMs).toBeLessThan(capMs / 2);
        expect(restored.receipt).toMatchObject({ bulkBytes: totalBytes, bulkByteSum: chunkCount * chunkByteSum });
    });

    test('relays pages whose candidates name an interface address, as Chromium gathers them with the microphone granted', async ({ browser }) => {
        test.skip(INTERFACE_ADDRESSES.length === 0, 'This machine has no IPv4 address but the loopback address.');
        // Chromium then binds a socket to each interface's address, which the loopback address does not reach.
        const pair = await openPair(browser, { permissions: ['microphone'] });

        const aliceRemoteName = await readSelectedRemoteEndpointName(pair, 'alice');
        const bobRemoteName = await readSelectedRemoteEndpointName(pair, 'bob');
        pair.relay.setImpairment(DELAYED);
        const delayedRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));
        const standIns = pair.endpoints.getStandIns();

        expect(pair.endpoints.getStandInFailures()).toEqual([]);
        expect(
            standIns.map((standIn) => standIn.realHost).filter((realHost) => !INTERFACE_ADDRESSES.includes(realHost))
        ).toEqual([]);
        expect(aliceRemoteName).toMatch(/^bob\/pc1\/c\d+$/u);
        expect(bobRemoteName).toMatch(/^alice\/pc1\/c\d+$/u);
        expect(Math.min(...delayedRoundTripsMs)).toBeGreaterThanOrEqual(2 * LATENCY_MS);
    });
});

test.describe('a page\'s WebSocket through the stream relay', () => {
    test('delays an echo by the latency each way, and no longer once the impairment is replaced', async ({ page }) => {
        const echoSocket = await openEchoSocket(page);

        const unimpairedRoundTripsMs = await measureRoundTripsMs(() => measureEchoRoundTripMs(echoSocket.socket));
        echoSocket.relay.setImpairment(DELAYED);
        const delayedRoundTripsMs = await measureRoundTripsMs(() => measureEchoRoundTripMs(echoSocket.socket));
        echoSocket.relay.setImpairment(UNIMPAIRED);
        const restoredRoundTripsMs = await measureRoundTripsMs(() => measureEchoRoundTripMs(echoSocket.socket));

        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(LATENCY_MS / 2);
        expect(Math.min(...delayedRoundTripsMs)).toBeGreaterThanOrEqual(2 * LATENCY_MS);
        expect(Math.min(...restoredRoundTripsMs)).toBeLessThan(LATENCY_MS / 2);
    });

    test('keeps a large send in the page\'s buffer while it drains at the bandwidth cap, and echoes it intact', async ({ page }) => {
        const bytesPerSecond = 6_000_000;
        const totalBytes = 24_000_000;
        // What the browser, the socket buffers and the relay's bound hold between the page and the cap. It was
        // 4.5 MB where this was written; the test allows for much more before the page must see any backpressure.
        const heldOutsidePageBytes = 12_000_000;
        const capMs = (totalBytes * 1000) / bytesPerSecond;
        const echoSocket = await openEchoSocket(page);

        echoSocket.relay.setImpairment({ ...UNIMPAIRED, bytesPerSecond });
        const capped = await sendEchoBulk(echoSocket.socket, totalBytes);
        echoSocket.relay.setImpairment(UNIMPAIRED);
        const restored = await sendEchoBulk(echoSocket.socket, totalBytes);
        const bufferedForMs = capped.bufferedSamples.findLast((sample) => sample.bufferedAmount > 0)?.atMs;

        expect(capped.bufferedSamples[0]?.bufferedAmount).toBe(totalBytes);
        expect(bufferedForMs).toBeGreaterThanOrEqual(((totalBytes - heldOutsidePageBytes) * 1000) / bytesPerSecond);
        expect(computeBufferDrainBytesPerSecond(capped)).toBeLessThan(2 * bytesPerSecond);
        // The last byte cannot reach the server through a path of this rate sooner, whatever the machine does.
        expect(capped.echoedAfterMs).toBeGreaterThanOrEqual(capMs);
        expect(capped.echoedAfterMs).toBeLessThan(5 * capMs);
        expect(capped).toMatchObject({ echoedBytes: totalBytes, echoedIntact: true });
        expect(restored.echoedAfterMs).toBeLessThan(capMs);
        expect(restored).toMatchObject({ echoedBytes: totalBytes, echoedIntact: true });
    });
});
