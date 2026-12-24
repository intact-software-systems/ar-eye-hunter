import { expect, test, type Browser, type Page } from '@playwright/test';

import { createNetworkImpairmentLink } from '../../../../packages/shared-test/network-impairment/create-network-impairment-link.ts';
import { computeNetworkImpairmentLinkSeed } from '../../../../packages/shared-test/network-impairment/network-impairment-relay-links.ts';
import { NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES } from '../../../../packages/shared-test/network-impairment/network-impairment-stream-relay.ts';
import type { NetworkImpairment } from '../../../../packages/shared-test/network-impairment/network-impairment.ts';
import {
    fillEchoSocket,
    measureEchoRoundTripMs,
    openRelayedEchoSocket,
    type RelayedEchoSocket
} from './open-relayed-echo-socket.ts';
import {
    measurePeerRoundTripMs,
    openRelayedPeerPair,
    PEER_BULK_BYTE_MODULUS,
    PEER_BULK_CHUNK_BYTES,
    readPeerBufferedAmount,
    readSelectedCandidatePair,
    sendPeerBulk,
    sendPeerNumbers,
    type RelayedPeerPair
} from './open-relayed-peer-pair.ts';

/**
 * The proof that the two network impairment relays impair what a real Chromium sends, and stop when the
 * impairment is replaced. It loads no product code and needs no server of the repository: the peers are blank
 * pages that the test signals itself, and the WebSocket server is an echo started here.
 *
 * It runs on every pull request, on machines of any speed. A lower bound it asserts is one the relay guarantees:
 * nothing leaves before its time, and a path of a rate carries no more. The one kind of upper bound it asserts is a
 * time under which the replaced impairment could not have delivered, so that a wide gap separates a slow machine
 * from an impairment still applied; everything else that takes long is bounded by each test's own timeout.
 */

const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 20_261_224
};
const LATENCY_MS = 150;
const DELAYED: NetworkImpairment = { ...UNIMPAIRED, latencyMs: LATENCY_MS };
const LOSSY: NetworkImpairment = { ...UNIMPAIRED, lossRatio: 0.1 };
const ROUND_TRIP_COUNT = 5;
const LOOPBACK_ADDRESS = '127.0.0.1';
/** Opening two pages and connecting them, or one page and its socket, on a machine that takes its time. */
const OPENING_BUDGET_MS = 30_000;
/** A state that comes within milliseconds, on a machine that takes its time. */
const POLLING = { timeout: 20_000 };

const openPairs: RelayedPeerPair[] = [];
const openEchoSockets: RelayedEchoSocket[] = [];

async function openPair(browser: Browser): Promise<RelayedPeerPair> {
    const pair = await openRelayedPeerPair(browser, UNIMPAIRED, {});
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

/**
 * The owner of the port whose stand-in a peer connection has selected as its remote candidate; none while no pair is
 * selected, or while the browser knows the candidate only by the packet it came from and states no address for it.
 */
async function readSelectedRemoteOwnerLabel(pair: RelayedPeerPair, peer: 'alice' | 'bob'): Promise<string | undefined> {
    const selected = await readSelectedCandidatePair(pair[peer]);
    return pair.endpoints.getStandIns().find((standIn) =>
        selected?.remoteAddress === LOOPBACK_ADDRESS && standIn.standInPort === selected.remotePort
    )?.ownerLabel;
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

test.afterEach(async () => {
    await Promise.all(openPairs.splice(0).map((pair) => pair.close()));
    await Promise.all(openEchoSockets.splice(0).map((echoSocket) => echoSocket.close()));
});

test.describe('WebRTC between two pages through the datagram relay', () => {
    test('names both directions by the pages, though the answerer\'s first packet precedes its registration', async ({ browser }) => {
        test.setTimeout(OPENING_BUDGET_MS + 2 * POLLING.timeout + 15_000);
        const pair = await openPair(browser);

        await expect.poll(() => readSelectedRemoteOwnerLabel(pair, 'alice'), POLLING).toBe('bob');
        await expect.poll(() => readSelectedRemoteOwnerLabel(pair, 'bob'), POLLING).toBe('alice');
        await measurePeerRoundTripMs(pair.alice);
        const linkNames = [...pair.relay.getCounts().byLinkName.keys()];

        expect(pair.endpoints.getStandInFailures()).toEqual([]);
        // A port the relay named itself, because its packet came before its page's registration, would read
        // `first-seen-<n>` here.
        expect(linkNames.toSorted()).toEqual(['alice>bob#1', 'bob>alice#1']);
        expect(new Set(pair.endpoints.getStandIns().map((standIn) => standIn.ownerLabel))).toEqual(
            new Set(['alice', 'bob'])
        );
    });

    test('delays a round trip by the latency each way, and no longer once the impairment is replaced', async ({ browser }) => {
        // Five round trips of twice the latency, and ten that take a few milliseconds each.
        test.setTimeout(OPENING_BUDGET_MS + 10 * ROUND_TRIP_COUNT * LATENCY_MS + 15_000);
        const pair = await openPair(browser);

        const unimpairedRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));
        pair.relay.setImpairment(DELAYED);
        const delayedRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));
        const delayedCounts = pair.relay.getCounts().byLinkName;
        pair.relay.setImpairment(UNIMPAIRED);
        const restoredRoundTripsMs = await measureRoundTripsMs(() => measurePeerRoundTripMs(pair.alice));

        expect(delayedCounts.get('alice>bob#1')?.released.units).toBeGreaterThan(0);
        expect(delayedCounts.get('bob>alice#1')?.released.units).toBeGreaterThan(0);
        // The relay never passes a packet on before its time, so no round trip is shorter, whatever the machine does.
        expect(Math.min(...delayedRoundTripsMs)).toBeGreaterThanOrEqual(2 * LATENCY_MS);
        // With the latency still applied the least would be twice it. The best of five takes a few milliseconds, so
        // half of that floor leaves a machine a stall of a whole latency in every one of the five.
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(LATENCY_MS);
        expect(Math.min(...restoredRoundTripsMs)).toBeLessThan(LATENCY_MS);
    });

    test('loses unreliable messages by the seed while the reliable channel delivers every one, and none once replaced', async ({ browser }) => {
        // Under loss the reliable channel waits out a retransmission timer for each packet lost, and longer for
        // one lost again: usually two seconds, now and then many more. Nothing here asserts how long.
        test.setTimeout(OPENING_BUDGET_MS + 150_000);
        const unreliableCount = 400;
        const reliableCount = 100;
        const pair = await openPair(browser);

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

    test('lets a seeded jitter reorder unreliable messages without changing or repeating one', async ({ browser }) => {
        test.setTimeout(OPENING_BUDGET_MS + 15_000);
        const unreliableCount = 400;
        const pair = await openPair(browser);

        // The numbers leave over 80 ms in many packets, each held for its own time up to 80 ms more.
        pair.relay.setImpairment({ ...UNIMPAIRED, jitterMs: 80 });
        const { unreliableNumbers } = await sendPeerNumbers(pair.alice, 'unreliable', unreliableCount);

        // The question that ends a send may overtake numbers under jitter, so how many arrived is not asserted.
        expect(unreliableNumbers.length).toBeGreaterThan(0);
        expect(unreliableNumbers).not.toEqual(unreliableNumbers.toSorted((left, right) => left - right));
        expect(new Set(unreliableNumbers).size).toBe(unreliableNumbers.length);
        expect(unreliableNumbers.filter((number) => !toNumbersBelow(unreliableCount).includes(number))).toEqual([]);
    });

    test('keeps a large reliable send in the sender\'s buffer while the bandwidth cap holds it, and delivers it no sooner than the cap allows', async ({ browser }) => {
        const bytesPerSecond = 125_000;
        const chunkCount = 32;
        const totalBytes = chunkCount * PEER_BULK_CHUNK_BYTES;
        const chunkByteSum = toNumbersBelow(PEER_BULK_CHUNK_BYTES).reduce(
            (sum, index) => sum + (index % PEER_BULK_BYTE_MODULUS),
            0
        );
        // What the path takes for all but the packet in hand, which the relay passes on when its last byte is due.
        const capFloorMs = ((totalBytes - 1500) * 1000) / bytesPerSecond;
        // The cap alone takes 4.2 seconds; SCTP sends again what the relay's short queue dropped.
        test.setTimeout(OPENING_BUDGET_MS + 20 * capFloorMs);
        const pair = await openPair(browser);

        // A path's queue is short: the relay drops what would wait longer, and SCTP slows to the cap.
        pair.relay.setImpairment({ ...UNIMPAIRED, bytesPerSecond, queueLimitMs: 200 });
        const cappedSend = sendPeerBulk(pair.alice, totalBytes);
        // At some moment the page still held bytes of its own while the relay held packets behind the cap.
        await expect.poll(
            async () => await readPeerBufferedAmount(pair.alice) > 0 && pair.relay.getHeldPacketCount() > 0,
            POLLING
        ).toBe(true);
        const capped = await cappedSend;
        pair.relay.setImpairment(UNIMPAIRED);
        const restored = await sendPeerBulk(pair.alice, totalBytes);
        const restoredCounts = pair.relay.getCounts().total;

        expect(capped.peakBufferedAmount).toBeGreaterThanOrEqual(totalBytes);
        // The last byte cannot leave a path of this rate sooner, whatever the machine does.
        expect(capped.deliveredAfterMs).toBeGreaterThanOrEqual(capFloorMs);
        expect(capped.receipt).toMatchObject({ bulkBytes: totalBytes, bulkByteSum: chunkCount * chunkByteSum });
        expect(restored.receipt).toMatchObject({ bulkBytes: totalBytes, bulkByteSum: chunkCount * chunkByteSum });
        expect(restoredCounts.queueDropped.units).toBe(0);
        // Under the cap it could not arrive within the floor; without it the send takes a fraction of a second.
        expect(restored.deliveredAfterMs).toBeLessThan(capFloorMs);
    });
});

test.describe('a page\'s WebSocket through the stream relay', () => {
    test('delays an echo by the latency each way, and no longer once the impairment is replaced', async ({ page }) => {
        test.setTimeout(OPENING_BUDGET_MS + 10 * ROUND_TRIP_COUNT * LATENCY_MS + 15_000);
        const echoSocket = await openEchoSocket(page);

        const unimpairedRoundTripsMs = await measureRoundTripsMs(() => measureEchoRoundTripMs(echoSocket.socket));
        echoSocket.relay.setImpairment(DELAYED);
        const delayedRoundTripsMs = await measureRoundTripsMs(() => measureEchoRoundTripMs(echoSocket.socket));
        echoSocket.relay.setImpairment(UNIMPAIRED);
        const restoredRoundTripsMs = await measureRoundTripsMs(() => measureEchoRoundTripMs(echoSocket.socket));

        // The relay never writes a byte before its time; the two bounds below are those of the WebRTC round trip.
        expect(Math.min(...delayedRoundTripsMs)).toBeGreaterThanOrEqual(2 * LATENCY_MS);
        expect(Math.min(...unimpairedRoundTripsMs)).toBeLessThan(LATENCY_MS);
        expect(Math.min(...restoredRoundTripsMs)).toBeLessThan(LATENCY_MS);
    });

    test('pushes back on the page while stalled, then carries what the page sent no faster than the cap, and echoes it intact', async ({ page }) => {
        const bytesPerSecond = 2_000_000;
        const chunkBytes = 262_144;
        // What the browser and the socket buffers of a machine hold is not known here: the page finds out.
        const maxBytes = 256 * 1024 * 1024;
        // A machine whose buffers hold 16 MB takes 8 seconds at the cap; this allows for ten times that.
        test.setTimeout(OPENING_BUDGET_MS + 120_000);
        const echoSocket = await openEchoSocket(page);

        const releasedBeforeStall = echoSocket.relay.getCounts().total.released.bytes;
        echoSocket.relay.stall();
        const fill = await fillEchoSocket(echoSocket.socket, { chunkBytes, settledPolls: 50, maxBytes });
        const filled = await fill.evaluate(({ sentBytes, bufferedAmount }) => ({ sentBytes, bufferedAmount }));
        // The relay reads what the socket buffers hold in its own time; it stops at its bound.
        await expect.poll(() => echoSocket.relay.getHeldBytes(), POLLING)
            .toBeGreaterThanOrEqual(NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES);
        const releasedWhileStalled = echoSocket.relay.getCounts().total.released.bytes;
        const cappedAtMs = performance.now();
        echoSocket.relay.setImpairment({ ...UNIMPAIRED, bytesPerSecond });
        const echo = await fill.evaluate(({ echoed }) => echoed);
        const echoedAfterMs = performance.now() - cappedAtMs;

        expect(filled.sentBytes).toBeLessThan(maxBytes);
        // Fifty polls in a row found bytes the page could not hand on.
        expect(filled.bufferedAmount).toBeGreaterThan(0);
        expect(releasedWhileStalled).toBe(releasedBeforeStall);
        // Every byte was still ahead of the relay when the cap began, and the last cannot reach the server sooner.
        expect(echoedAfterMs).toBeGreaterThanOrEqual(((filled.sentBytes - 1460) * 1000) / bytesPerSecond);
        expect(echo).toEqual({ echoedBytes: filled.sentBytes, echoedIntact: true });
    });
});
