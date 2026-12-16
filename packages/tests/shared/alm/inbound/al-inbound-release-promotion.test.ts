import '../../../setup-browser-indexeddb.ts';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage, type ALNackPayload } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { toALInboundLocalDeliveryEffectId, toALInboundReleaseEffectId } from '@shared/alm/inbound/al-inbound-effect-intent.ts';
import type { ALInboundRuntimeDiagnosticsEvent } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { AL_INBOUND_WORK_PAGE_SIZE } from '@shared/alm/inbound/read-al-inbound-work-selection.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SOURCE,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';

type EffectDrain = Extract<ALInboundRuntimeDiagnosticsEvent, { kind: 'effect-drain'; }>;

/**
 * Measured on the in-memory runtime: the batch that delivers seq 1, the message that closed the gap,
 * hands on fifteen releases behind it and reaches the page; each of the next three runs the release
 * its page cleared plus the 15 it hands on, and the last runs the one release left. One release per
 * batch took 65 batches here before a completed delivery handed its place on.
 */
const BUFFERED_64_DRAIN_BATCHES = 5;
const BUFFERED_64_CLAIMED_PER_BATCH = [...Array(4).fill(AL_INBOUND_WORK_PAGE_SIZE), 1];
const BUFFERED_64_PROMOTED_PER_BATCH = [15, 15, 15, 15, 0];
const DRAIN_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 30_000;
const WAIT = { timeout: DRAIN_TIMEOUT_MS, interval: 5 };
const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
/** The WS server's peer id, as `WsQueueBoxServerService` composes its inbound owner. */
const SERVER_PEER_ID = 'default-qbox-server';

describe('promotion of a buffered track\'s next release', () => {
    // Pins that a batch hands on exactly the deliveries it ran behind their own track's previous delivery, the dispatch
    // that closed the gap included, and that the track is received in order.
    it('delivers a buffered track in sequence order, each delivery handed on only after its predecessor delivered', async () => {
        const deliveredSeqs: (number | undefined)[] = [];
        const fixture = await startInboundRuntime('promotion-order', {
            gateDispatch: async (msg) => {
                deliveredSeqs.push(msg.ordering?.seq);
            }
        });

        const drains = await admitBufferedTrack(fixture, { buffered: 20 });

        expect(deliveredSeqs).toEqual(toSequence(1, 21));
        expect(sumPromoted(drains)).toBeGreaterThan(0);
        const deliveries = toTrackDeliveries(toSequence(1, 21).map(toBufferedTrackMessage));
        for (const drain of drains) {
            expect(drain.promoted).toBe(countDeliveriesBehindTheirPredecessor(drain, deliveries));
        }
        expect(drains.map((drain) => drain.promoted)).toEqual([15, 4]);
    });

    // Pins the page bound on a buffered drain: the batch of the message that closed the gap hands on until the page is
    // full, and no batch runs more than a page.
    it(`drains a 64-message buffered track in ${BUFFERED_64_DRAIN_BATCHES} batches, none running more than a page`, async () => {
        const fixture = await startInboundRuntime('promotion-batches', {});

        const drains = await admitBufferedTrack(fixture, { buffered: 64 });

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual(toSequence(1, 65));
        expect(drains).toHaveLength(BUFFERED_64_DRAIN_BATCHES);
        expect(drains.map((drain) => drain.claimedCount)).toEqual(BUFFERED_64_CLAIMED_PER_BATCH);
        expect(drains.map((drain) => drain.promoted)).toEqual(BUFFERED_64_PROMOTED_PER_BATCH);
    }, TEST_TIMEOUT_MS);

    // Pins that a delivery is handed on only behind its own track's previous delivery, with two tracks buffered at once:
    // every hand-on a drain counts is one behind its own track's predecessor, so a cross-track hand-on reads red, and
    // every claim of a track after the drain's first of it is such a hand-on. Nothing orders the second gap-closer's
    // commit against the first one's batch, so the two may share a page (claims 16 then 8) or not (12 and 12): the case
    // pins what holds in both, not a total that depends on which.
    it('hands on a delivery only behind its own track\'s predecessor, on two buffered tracks', async () => {
        const delivered: string[] = [];
        const fixture = await startInboundRuntime('promotion-tracks', {
            gateDispatch: async (msg) => {
                delivered.push(`${msg.ordering?.orderingKey}:${msg.ordering?.seq}`);
            }
        });
        for (let seq = 2; seq <= 12; seq += 1) {
            await fixture.runtime.admitIncomingMessage(createTrackMessage('chat', seq), INBOUND_TEST_SOURCE);
            await fixture.runtime.admitIncomingMessage(createTrackMessage('other', seq), INBOUND_TEST_SOURCE);
        }
        const before = fixture.diagnostics.length;

        await fixture.runtime.admitIncomingMessage(createTrackMessage('chat', 1), INBOUND_TEST_SOURCE);
        await fixture.runtime.admitIncomingMessage(createTrackMessage('other', 1), INBOUND_TEST_SOURCE);
        await vi.waitFor(
            () => expect(sumCompleted(readClaimingDrains(fixture.diagnostics.slice(before)))).toBe(24),
            { timeout: DRAIN_TIMEOUT_MS, interval: 5 }
        );

        const drains = readClaimingDrains(fixture.diagnostics.slice(before));
        expect(delivered.filter((track) => track.startsWith('chat:'))).toEqual(toSequence(1, 12).map((seq) => `chat:${seq}`));
        expect(delivered.filter((track) => track.startsWith('other:'))).toEqual(toSequence(1, 12).map((seq) => `other:${seq}`));
        expect(sumPromoted(drains)).toBeGreaterThan(0);
        const deliveries = toTrackDeliveries(
            ['chat', 'other'].flatMap((track) => toSequence(1, 12).map((seq) => createTrackMessage(track, seq)))
        );
        for (const drain of drains) {
            expect(drain.promoted).toBe(countDeliveriesBehindTheirPredecessor(drain, deliveries));
            expect(drain.promoted).toBe(countDeliveriesAfterTheirTracksFirst(drain, deliveries));
        }
    });

    it('promotes nothing behind a release that did not complete, and delivers it on its retry before its successor', async () => {
        const deliveredSeqs: (number | undefined)[] = [];
        let failedOnce = false;
        const fixture = await startInboundRuntime('promotion-failed-predecessor', {
            gateDispatch: async (msg) => {
                if (msg.ordering?.seq === 5 && !failedOnce) {
                    failedOnce = true;
                    throw new Error('The consumer failed this delivery once');
                }
                deliveredSeqs.push(msg.ordering?.seq);
            }
        });

        const drains = await admitBufferedTrack(fixture, { buffered: 9 });

        expect(deliveredSeqs).toEqual(toSequence(1, 10));
        const failedDrain = drains.find((drain) => drain.rescheduledCount > 0);
        expect(failedDrain).toBeDefined();
        const failedRunOrder = failedDrain!.claimedEffectIds.map(toReleaseSeq);
        expect(failedRunOrder).toContain(5);
        expect(failedRunOrder).not.toContain(6);
    });
});

describe('delivery progress on a recorded track', () => {
    it('opens its progress at the entry, so the entered copy and its successor deliver in order', async () => {
        const deliveredSeqs: (number | undefined)[] = [];
        const fixture = await startInboundRuntime('progress-entry', {
            gateDispatch: async (msg) => {
                deliveredSeqs.push(msg.ordering?.seq);
            }
        });

        await admitRecorded(fixture, 300, {});
        await vi.waitFor(() => expect(deliveredSeqs).toEqual([300]), WAIT);
        await admitRecorded(fixture, 301, {});

        await vi.waitFor(() => expect(deliveredSeqs).toEqual([300, 301]), WAIT);
        await vi.waitFor(async () => expect(await readCompletedThrough(fixture, 301)).toBe(301), WAIT);
    }, TEST_TIMEOUT_MS);

    it('jumps its progress over an omission, the omitted copy waiting for its own prior\'s delivery', async () => {
        const deliveredSeqs: (number | undefined)[] = [];
        let releaseSecond: () => void = () => {};
        const secondHeld = new Promise<void>((resolve) => {
            releaseSecond = resolve;
        });
        const fixture = await startInboundRuntime('progress-omission', {
            gateDispatch: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    await secondHeld;
                }
                deliveredSeqs.push(msg.ordering?.seq);
            }
        });

        await admitRecorded(fixture, 1, {});
        await vi.waitFor(() => expect(deliveredSeqs).toEqual([1]), WAIT);
        await admitRecorded(fixture, 2, {});
        await admitRecorded(fixture, 5, { [INBOUND_TEST_SELF_PEER_ID]: 2 });
        await vi.waitFor(async () => expect(await readCompletedThrough(fixture, 5)).toBe(1), WAIT);
        expect(deliveredSeqs).toEqual([1]);
        releaseSecond();

        await vi.waitFor(() => expect(deliveredSeqs).toEqual([1, 2, 5]), WAIT);
        await vi.waitFor(async () => expect(await readCompletedThrough(fixture, 5)).toBe(5), WAIT);
    }, TEST_TIMEOUT_MS);
});

describe('the WS server, ordering hop of every track, at a recorded copy whose audience does not name it', () => {
    it('enters the track at the copy and asks no gap: the record speaks for the frozen audience, not for the hop', async () => {
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            stores: createInboundTestStores({
                namespace: 'server-entry',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            effectWorkerId: 'al-inbound:server-entry',
            selfPeerId: SERVER_PEER_ID,
            orderingObserver: 'every-track'
        });
        await fixture.runtime.ready();
        const message = toRepairedMessage(createRecordedMessage(3, {}));

        await fixture.runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE);

        const trackKey = toALOrderingTrackKey(message)!;
        expect(await fixture.stores.admissionStore.readOrderingSnapshot(trackKey, Date.now()))
            .toMatchObject({ lastContiguousSeq: 3, bufferedSeqs: [] });
        expect(readGapNacks(fixture)).toEqual([]);
    });
});

describe('a fresh receiver whose first copy of a recorded track is not the track\'s first', () => {
    it('asks the missing start at copy 2, then delivers 1, 2 and 3 in order and refuses nothing as before its entry', async () => {
        const deliveredSeqs: (number | undefined)[] = [];
        const fixture = await startInboundRuntime('missing-start', {
            gateDispatch: async (msg) => {
                deliveredSeqs.push(msg.ordering?.seq);
            }
        });

        for (const seq of [2, 3, 1]) {
            await fixture.runtime.admitIncomingMessage(toRepairedMessage(createRecordedMessage(seq, {})), INBOUND_TEST_SOURCE);
        }

        await vi.waitFor(async () => expect(await readCompletedThrough(fixture, 3)).toBe(3), WAIT);
        expect(deliveredSeqs).toEqual([1, 2, 3]);
        const nacks = fixture.controlSends.flat().flatMap((msg) => {
            const control = decodeALPeerControlMessage(msg).right;
            return control?.type === 'nack' ? [control.payload] : [];
        });
        expect(nacks.find((nack) => nack.msgId === 'recorded-2'))
            .toMatchObject({ reason: 'gap', expectedSeq: 1, missingRanges: [{ from: 1, to: 1 }] });
        expect(nacks.filter((nack) => nack.reason === 'before-entry')).toEqual([]);
        expect(fixture.diagnostics.filter((event) => event.kind === 'ordering-position')).toEqual([]);
    }, TEST_TIMEOUT_MS);

    it('enters at copy 2 when its plan repairs no gap, delivering 2 and 3 and asking for nothing', async () => {
        const deliveredSeqs: (number | undefined)[] = [];
        const fixture = await startInboundRuntime('unrepaired-start', {
            gateDispatch: async (msg) => {
                deliveredSeqs.push(msg.ordering?.seq);
            }
        });

        await admitRecorded(fixture, 2, {});
        await admitRecorded(fixture, 3, {});

        await vi.waitFor(async () => expect(await readCompletedThrough(fixture, 3)).toBe(3), WAIT);
        expect(deliveredSeqs).toEqual([2, 3]);
        expect(readGapNacks(fixture)).toEqual([]);
    }, TEST_TIMEOUT_MS);
});

async function admitRecorded(
    fixture: InboundTestRuntime,
    seq: number,
    priorSeqByRecipient: Readonly<Record<string, number>>
): Promise<void> {
    await fixture.runtime.admitIncomingMessage(createRecordedMessage(seq, priorSeqByRecipient), INBOUND_TEST_SOURCE);
}

/** A copy its authority recorded, frozen to `recipientPeerIds` (the fixture's receiver by default) as a room copy is. */
function createRecordedMessage(
    seq: number,
    priorSeqByRecipient: Readonly<Record<string, number>>,
    recipientPeerIds: readonly string[] = [INBOUND_TEST_SELF_PEER_ID]
): ALMessage {
    const message = createInboundTestMessage({ msgId: `recorded-${seq}`, seq });
    return {
        ...message,
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds, snapshotVersion: 1 },
        ordering: { ...message.ordering, priorSeqByRecipient }
    };
}

/** The copy with the gap repair its sender asked for, which the open-at-start rule requires. */
function toRepairedMessage(message: ALMessage): ALMessage {
    return { ...message, qos: { ...message.qos, repair: { algo: 'retransmit' } } };
}

function readGapNacks(fixture: InboundTestRuntime): readonly ALNackPayload[] {
    return fixture.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control?.type === 'nack' && control.payload.reason === 'gap' ? [control.payload] : [];
    });
}

async function readCompletedThrough(fixture: InboundTestRuntime, seq: number): Promise<number> {
    const trackKey = toALOrderingTrackKey(createInboundTestMessage({ msgId: 'track', seq }))!;
    return (await fixture.stores.admissionStore.readOrderedDelivery(trackKey, seq, 'every-track')).completedThrough;
}

async function startInboundRuntime(
    namespace: string,
    ports: Pick<CreateInboundTestRuntimeInput, 'gateDispatch'>
): Promise<InboundTestRuntime> {
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        stores: createInboundTestStores({
            namespace,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        }),
        effectWorkerId: `al-inbound:${namespace}`,
        ...ports
    });
    await fixture.runtime.ready();
    fixture.queueEngine.start();
    onTestFinished(() => fixture.queueEngine.stop());
    return fixture;
}

/** Seq 2 to `buffered + 1` first, then seq 1: every drain from seq 1's admission until the whole track is delivered. */
async function admitBufferedTrack(
    fixture: InboundTestRuntime,
    input: { readonly buffered: number; }
): Promise<readonly EffectDrain[]> {
    for (let seq = 2; seq <= input.buffered + 1; seq += 1) {
        await fixture.runtime.admitIncomingMessage(toBufferedTrackMessage(seq), INBOUND_TEST_SOURCE);
    }
    const before = fixture.diagnostics.length;
    await fixture.runtime.admitIncomingMessage(toBufferedTrackMessage(1), INBOUND_TEST_SOURCE);
    // A batch states its drain after its releases flush, so the last delivery lands before its drain does.
    await vi.waitFor(
        () => expect(sumCompleted(readClaimingDrains(fixture.diagnostics.slice(before)))).toBe(input.buffered + 1),
        { timeout: DRAIN_TIMEOUT_MS, interval: 5 }
    );
    return readClaimingDrains(fixture.diagnostics.slice(before));
}

function createTrackMessage(orderingKey: string, seq: number): ALMessage {
    const message = createInboundTestMessage({ msgId: `${orderingKey}-${seq}`, seq });
    return { ...message, ordering: { orderingKey, seq } };
}

function readClaimingDrains(events: readonly ALInboundRuntimeDiagnosticsEvent[]): readonly EffectDrain[] {
    return events.filter((event): event is EffectDrain => event.kind === 'effect-drain' && event.claimedCount > 0);
}

function sumCompleted(drains: readonly EffectDrain[]): number {
    return drains.reduce((sum, drain) => sum + drain.completedCount, 0);
}

function sumPromoted(drains: readonly EffectDrain[]): number {
    return drains.reduce((sum, drain) => sum + drain.promoted, 0);
}

/** The message at `seq` of the buffered track `admitBufferedTrack` admits. */
function toBufferedTrackMessage(seq: number): ALMessage {
    return createInboundTestMessage({ msgId: `m-${seq}`, seq });
}

interface TrackDelivery {
    readonly track: string;
    readonly seq: number;
}

/** The track position of every delivery row the messages may own, a dispatch or a release, by effect id. */
function toTrackDeliveries(messages: readonly ALMessage[]): ReadonlyMap<string, TrackDelivery> {
    return new Map(messages.flatMap((msg) => {
        const delivery: TrackDelivery = { track: toALOrderingTrackKey(msg)!, seq: msg.ordering!.seq! };
        return [
            [toALInboundLocalDeliveryEffectId(msg), delivery],
            [toALInboundReleaseEffectId(delivery.track, delivery.seq), delivery]
        ] as const;
    }));
}

/**
 * A delivery the batch ran after its own track's previous delivery, a dispatch or a release, ran earlier in it: the only
 * kind a hand-on may add.
 */
function countDeliveriesBehindTheirPredecessor(drain: EffectDrain, deliveries: ReadonlyMap<string, TrackDelivery>): number {
    return drain.claimedEffectIds.filter((effectId, index) => {
        const delivery = deliveries.get(effectId);
        return delivery !== undefined &&
            drain.claimedEffectIds.slice(0, index).some((earlier) => {
                const previous = deliveries.get(earlier);
                return previous?.track === delivery.track && previous.seq === delivery.seq - 1;
            });
    }).length;
}

/**
 * The drain's delivery claims after the first it claimed of each track: a track's first claim in a drain is the page's,
 * so every later one must be a hand-on. A claim that is not a delivery counts in neither.
 */
function countDeliveriesAfterTheirTracksFirst(drain: EffectDrain, deliveries: ReadonlyMap<string, TrackDelivery>): number {
    const tracks = drain.claimedEffectIds.flatMap((effectId) => {
        const delivery = deliveries.get(effectId);
        return delivery === undefined ? [] : [delivery.track];
    });
    return tracks.length - new Set(tracks).size;
}

function toRelease(effectId: string): { readonly track: string; readonly seq: number; } | undefined {
    const parts = effectId.split(':');
    return parts[0] === 'release' && parts.length >= 3
        ? { track: parts.slice(1, -1).join(':'), seq: Number(parts.at(-1)) }
        : undefined;
}

function toReleaseSeq(effectId: string): number | undefined {
    return toRelease(effectId)?.seq;
}

function toSequence(from: number, to: number): number[] {
    return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}
