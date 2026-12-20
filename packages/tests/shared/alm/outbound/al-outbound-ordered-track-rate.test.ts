import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { computeALOutboundTrackHoldMs, normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate,
    toALOrderedTrackRateCharge,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { toALOutboundMintingPlan } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import { toALOutboundCanonicalKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createVolatileOutboundTestStores,
    loseOutboundCommitAttempts,
    readOutboundTestAdmission,
    runOutboundWorkTask,
    waitForOutboundWorkDrained,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

const SESSION_ID = 'session-a';
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

const VOLATILE_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'volatile',
    preparedMessages: [{ peer: 'receiver' }]
});

interface SessionCarrierInput {
    readonly orderedTrackRate: ALOrderedTrackRate | undefined;
    readonly clock: { nowMs: number; };
    readonly carrier?: ALDeliveryCarrier;
    /** The msgIds this carrier plans at stage `hand-over`, as the WS client does for a copy RTC admitted. */
    readonly handedOverMsgIds?: ReadonlySet<string>;
    /** The carrier's own plan before the minting plan marks it; one volatile copy unless a test says otherwise. */
    readonly carrierPlanner?: ALOutboundPlanner<OutboundTestPayload>;
}

interface SessionCarrier {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly stores: OutboundTestStores;
    readonly volatileStores: ReturnType<typeof createVolatileOutboundTestStores>;
}

/** One browser carrier's outbound: the minting plan at a first admission, as both carriers compose it. */
function createSessionCarrier(input: SessionCarrierInput): SessionCarrier {
    const stores = createDefaultOutboundTestStores();
    const volatileStores = createVolatileOutboundTestStores();
    const handedOver = input.handedOverMsgIds ?? new Set<string>();
    const carrierPlanner = input.carrierPlanner ?? VOLATILE_PLANNER;
    const runtime = createDefaultOutboundTestRuntime({
        carrier: input.carrier,
        stores,
        volatileStores,
        orderedTrackRate: input.orderedTrackRate,
        nowMs: () => input.clock.nowMs,
        planOutgoingMessage: (msg, authority) =>
            toALOutboundMintingPlan(
                carrierPlanner(msg, authority),
                authority !== undefined ? 'replan' : handedOver.has(msg.id.msgId) ? 'hand-over' : 'admission',
                SESSION_ID
            ),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    return { runtime, stores, volatileStores };
}

function createLedger(limits: ALOrderedTrackRateLimits = AL_ORDERED_TRACK_RATE_LIMITS): ALOrderedTrackRate {
    return new ALOrderedTrackRate({
        limits,
        roomTrackHoldMs: computeALOutboundTrackHoldMs(normalizeALRuntimeStoreRetention()),
        heldRoomTracks: new LatestRepository<string, true>({ evictsPerWindow: 0 })
    });
}

function createClock(): { nowMs: number; } {
    return { nowMs: Date.now() };
}

describe('the ordered track rate at a browser carrier\'s first admission (R1)', () => {
    it('refuses an own ordered send past the track\'s rate with capacity, and writes nothing for it', async () => {
        const clock = createClock();
        const { runtime, stores, volatileStores } = createSessionCarrier({ orderedTrackRate: createLedger(), clock });
        await runtime.enqueueIfAbsent(createRoomSend('m-1', { orderingKey: 'chat' }));
        await runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));
        const refusedSend = createRoomSend('m-3', { orderingKey: 'chat' });

        const refused = await runtime.enqueueIfAbsent(refusedSend);

        expect(refused.verdict).toEqual({
            kind: 'refused',
            reason: 'capacity',
            limit: 'ordered-track-rate',
            detail: expect.stringContaining('2 sends a second on this track, burst 2; next in 500 ms')
        });
        expect(refused.entries).toEqual([]);
        for (const pair of [stores, volatileStores]) {
            expect(await pair.admissionStore.readSentMessage(refusedSend.id.msgId)).toBeUndefined();
            expect(await pair.workQueue.getItem(toALOutboundCanonicalKey(pair.admissionStore.canonicalScope, refusedSend)))
                .toBeUndefined();
        }
    });

    it('takes no sequence for a refused send: the next admitted send takes the one it would have', async () => {
        const clock = createClock();
        const { runtime } = createSessionCarrier({ orderedTrackRate: createLedger(), clock });
        const first = await runtime.enqueueIfAbsent(createRoomSend('m-1', { orderingKey: 'chat' }));
        const second = await runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));
        const refused = await runtime.enqueueIfAbsent(createRoomSend('m-3', { orderingKey: 'chat' }));
        clock.nowMs += 500;
        const next = await runtime.enqueueIfAbsent(createRoomSend('m-4', { orderingKey: 'chat' }));

        expect([first, second].map(({ message }) => message.ordering?.seq)).toEqual([1, 2]);
        expect(refused.verdict.kind).toBe('refused');
        expect(refused.message.ordering?.seq).toBeUndefined();
        expect(next.verdict).toMatchObject({ kind: 'admitted' });
        expect(next.message.ordering?.seq).toBe(3);
    });

    it('admits a refused send that stated its sequence at that sequence when it is sent again later', async () => {
        const clock = createClock();
        const { runtime } = createSessionCarrier({ orderedTrackRate: createLedger(), clock });
        await runtime.enqueueIfAbsent(createRoomSend('m-1', { orderingKey: 'chat' }));
        await runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));
        const stated = createRoomSend('m-5', { orderingKey: 'chat', seq: 5 });

        const refused = await runtime.enqueueIfAbsent(stated);
        clock.nowMs += 500;
        const again = await runtime.enqueueIfAbsent(stated);

        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' });
        expect(again.verdict).toMatchObject({ kind: 'admitted' });
        expect(again.message.ordering?.seq).toBe(5);
    });

    it('spends nothing for an explicit dispatch plan, as the relay forwards and the WS server state', async () => {
        const clock = createClock();
        const ledger = createLedger();
        const { runtime } = createSessionCarrier({ orderedTrackRate: ledger, clock });
        await runtime.enqueueIfAbsent(createRoomSend('m-1', { orderingKey: 'chat' }));
        await runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));
        const forwarded = createRoomSend('m-3', { orderingKey: 'chat', seq: 3 });

        const result = await runtime.enqueueIfAbsent(forwarded, {
            ...VOLATILE_PLANNER(forwarded, undefined),
            chargesOrderedTrackRate: true
        });

        expect(result.verdict).toMatchObject({ kind: 'admitted' });
    });

    it('spends nothing for a copy handed over to WS after its RTC admission', async () => {
        const clock = createClock();
        const ledger = createLedger();
        const handedOver = createRoomSend('m-3', { orderingKey: 'chat', seq: 3 });
        const rtc = createSessionCarrier({ orderedTrackRate: ledger, clock, carrier: 'rtc' });
        const ws = createSessionCarrier({
            orderedTrackRate: ledger,
            clock,
            carrier: 'ws',
            handedOverMsgIds: new Set([handedOver.id.msgId])
        });
        await rtc.runtime.enqueueIfAbsent(createRoomSend('m-1', { orderingKey: 'chat' }));
        await rtc.runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));

        const handOver = await ws.runtime.enqueueIfAbsent(handedOver);
        const fresh = await ws.runtime.enqueueIfAbsent(createRoomSend('m-4', { orderingKey: 'chat' }));

        expect(handOver.verdict).toMatchObject({ kind: 'admitted' });
        expect(fresh.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' });
    });

    it('spends nothing for a second first admission of one msgId, as the WS leg after a refused RTC leg', async () => {
        const clock = createClock();
        const ledger = createLedger();
        const rtc = createSessionCarrier({ orderedTrackRate: ledger, clock, carrier: 'rtc' });
        const ws = createSessionCarrier({ orderedTrackRate: ledger, clock, carrier: 'ws' });
        const send = createRoomSend('m-1', { orderingKey: 'chat' });
        await rtc.runtime.enqueueIfAbsent(send);

        const wsLeg = await ws.runtime.enqueueIfAbsent(send);
        const second = await ws.runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));
        const third = await ws.runtime.enqueueIfAbsent(createRoomSend('m-3', { orderingKey: 'chat' }));

        expect(wsLeg.verdict).toMatchObject({ kind: 'admitted' });
        expect(second.verdict).toMatchObject({ kind: 'admitted' });
        expect(third.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' });
    });

    it('never charges an unordered send or a control that names a key', async () => {
        const clock = createClock();
        const ledger = createLedger();
        // The envelope every browser planner states, so the control's own deadline survives its plan.
        const enveloping: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) =>
            VOLATILE_PLANNER(toALOutboundMessage(msg, normalizeALQosPolicy(msg, {}).effective), authority);
        const { runtime } = createSessionCarrier({ orderedTrackRate: ledger, clock, carrierPlanner: enveloping });
        const control = { ...createAck(), ordering: { orderingKey: 'chat' } };

        const results = await runtime.enqueueAllIfAbsent([
            createRoomSend('unordered-1', {}),
            createRoomSend('unordered-2', {}),
            createRoomSend('unordered-3', {}),
            control
        ], null);

        expect(results.map(({ verdict }) => verdict.kind)).toEqual(['admitted', 'admitted', 'admitted', 'admitted']);
        expect(chargeProbes(ledger, control, clock.nowMs)).toEqual(['spent', 'spent']);
    });

    it('never charges an edge-ordered room send, which carries its stamp in its payload and names no key', async () => {
        const clock = createClock();
        const { runtime } = createSessionCarrier({ orderedTrackRate: createLedger(), clock });
        const edgeOrdered = [1, 2, 3].map((position) =>
            createRoomSend(`edge-${position}`, {}, {
                edgeOrder: { stream: 'stream-1', position, lowestOpenPosition: 1, earlierCanArriveUntilMs: 0 },
                payload: { position }
            })
        );

        const results = await runtime.enqueueAllIfAbsent(edgeOrdered, null);

        expect(results.map(({ verdict }) => verdict.kind)).toEqual(['admitted', 'admitted', 'admitted']);
    });

    it('never charges a send its carrier\'s plan already drops', async () => {
        const clock = createClock();
        const ledger = createLedger();
        const noRoute: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
            msg,
            dropReason: 'No route',
            dropReasonCode: 'no-route',
            lane: 'volatile',
            preparedMessages: []
        });
        const { runtime } = createSessionCarrier({ orderedTrackRate: ledger, clock, carrierPlanner: noRoute });
        const send = createRoomSend('m-1', { orderingKey: 'chat' });

        const result = await runtime.enqueueIfAbsent(send);

        expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(chargeProbes(ledger, send, clock.nowMs)).toEqual(['spent', 'spent']);
    });

    it('answers a re-enqueue of an admitted msgId within the window duplicate, spending nothing', async () => {
        const clock = createClock();
        const { runtime } = createSessionCarrier({ orderedTrackRate: createLedger(), clock });
        const send = createRoomSend('m-1', { orderingKey: 'chat' });
        await runtime.enqueueIfAbsent(send);

        const again = await runtime.enqueueIfAbsent(send);
        const second = await runtime.enqueueIfAbsent(createRoomSend('m-2', { orderingKey: 'chat' }));
        const third = await runtime.enqueueIfAbsent(createRoomSend('m-3', { orderingKey: 'chat' }));

        expect(again.verdict).toEqual({ kind: 'duplicate' });
        expect(again.message.ordering?.seq).toBe(1);
        expect(second.verdict).toMatchObject({ kind: 'admitted' });
        expect(third.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' });
    });

    it('spends one token for a send whose commit lost the track\'s head and was replayed', async () => {
        const startedAtMs = Date.now();
        // The work queue schedules the replay on the real clock, so this runtime reads it too.
        const clock = {
            get nowMs() {
                return Date.now();
            }
        };
        const ledger = createLedger();
        const { runtime, stores } = createSessionCarrier({ orderedTrackRate: ledger, clock });
        const early = createRoomSend('early', { orderingKey: 'chat' });
        const late = createRoomSend('late', { orderingKey: 'chat' });
        // Another tab's send of the track commits before each attempt of `late`, so each loses the head it read.
        loseOutboundCommitAttempts(stores.admissionStore, async (commit) => {
            const bundle = await readOutboundTestAdmission({
                store: stores.admissionStore,
                message: early,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() },
                planner: (msg, authority) => ({ ...VOLATILE_PLANNER(msg, authority), mintsSequence: true, lane: 'durable' })
            });
            expect(await commit(bundle)).toBe('committed');
        });

        expect((await runtime.enqueueIfAbsent(late)).verdict.kind).toBe('pending');
        await runOutboundWorkTask(runtime);
        await waitForOutboundWorkDrained(stores);

        expect((await stores.admissionStore.readSentMessage(late.id.msgId))?.msg.ordering?.seq).toBe(2);
        // Read at the instant of the charge, before any refill: the one token `late` left, and no second spend.
        expect(chargeProbes(ledger, late, startedAtMs)).toEqual(['spent', 'refused']);
    });

    it('charges nothing in a runtime without a ledger, as the WS server and relays are', async () => {
        const clock = createClock();
        const { runtime } = createSessionCarrier({ orderedTrackRate: undefined, clock });

        const results = await runtime.enqueueAllIfAbsent(
            ['m-1', 'm-2', 'm-3'].map((name) => createRoomSend(name, { orderingKey: 'chat' })),
            null
        );

        expect(results.map(({ verdict }) => verdict.kind)).toEqual(['admitted', 'admitted', 'admitted']);
        expect(results.map(({ message }) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });
});

describe('the bound on the room tracks a page holds, at a browser carrier\'s first admission', () => {
    const TWO_ROOM_TRACKS: ALOrderedTrackRateLimits = { ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 2 };

    it('refuses the 257th room track at the shipped bound as the capacity drop, writing nothing', async () => {
        const clock = createClock();
        const { runtime, stores, volatileStores } = createSessionCarrier({ orderedTrackRate: createLedger(), clock });
        const opened = await runtime.enqueueAllIfAbsent(
            Array.from({ length: 256 }, (_, track) => createRoomSend(`open-${track}`, { orderingKey: `track-${track}` })),
            null
        );
        const refusedSend = createRoomSend('m-257', { orderingKey: 'track-256' });

        const refused = await runtime.enqueueIfAbsent(refusedSend);

        expect(opened.every(({ verdict }) => verdict.kind === 'admitted')).toBe(true);
        expect(refused.verdict).toEqual({
            kind: 'refused',
            reason: 'capacity',
            limit: 'room-tracks',
            detail: expect.stringContaining('256 held of 256')
        });
        expect(refused.entries).toEqual([]);
        expect(refused.message.ordering?.seq).toBeUndefined();
        for (const pair of [stores, volatileStores]) {
            expect(await pair.admissionStore.readSentMessage(refusedSend.id.msgId)).toBeUndefined();
            expect(await pair.workQueue.getItem(toALOutboundCanonicalKey(pair.admissionStore.canonicalScope, refusedSend)))
                .toBeUndefined();
        }
    });

    it('takes no sequence for a refused track, and admits a held track at the bound at its next sequence', async () => {
        const clock = createClock();
        const { runtime } = createSessionCarrier({ orderedTrackRate: createLedger(TWO_ROOM_TRACKS), clock });
        await runtime.enqueueIfAbsent(createRoomSend('chat-1', { orderingKey: 'chat' }));
        await runtime.enqueueIfAbsent(createRoomSend('moves-1', { orderingKey: 'moves' }));

        const refused = await runtime.enqueueIfAbsent(createRoomSend('cursor-1', { orderingKey: 'cursor' }));
        const held = await runtime.enqueueIfAbsent(createRoomSend('chat-2', { orderingKey: 'chat' }));

        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'room-tracks' });
        expect(held.verdict).toMatchObject({ kind: 'admitted' });
        expect(held.message.ordering?.seq).toBe(2);
    });

    it('counts one room track across both carriers of the session', async () => {
        const clock = createClock();
        const ledger = createLedger(TWO_ROOM_TRACKS);
        const rtc = createSessionCarrier({ orderedTrackRate: ledger, clock, carrier: 'rtc' });
        const ws = createSessionCarrier({ orderedTrackRate: ledger, clock, carrier: 'ws' });
        await rtc.runtime.enqueueIfAbsent(createRoomSend('chat-1', { orderingKey: 'chat' }));
        await ws.runtime.enqueueIfAbsent(createRoomSend('moves-1', { orderingKey: 'moves' }));

        const refused = await rtc.runtime.enqueueIfAbsent(createRoomSend('cursor-1', { orderingKey: 'cursor' }));

        expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'capacity', limit: 'room-tracks' });
        expect(ledger.readReport(clock.nowMs).roomTracksHeld).toBe(2);
    });

    it('charges the ledger what the facade charges for the same send', async () => {
        const clock = createClock();
        const ledger = createLedger();
        const charged: ALOrderedTrackRate.Charge[] = [];
        const charge = ledger.charge.bind(ledger);
        const recording = Object.assign(ledger, {
            charge: (input: ALOrderedTrackRate.Charge) => {
                charged.push(input);
                return charge(input);
            }
        });
        const { runtime } = createSessionCarrier({ orderedTrackRate: recording, clock });
        const send = createRoomSend('m-1', { orderingKey: 'chat' });

        await runtime.enqueueIfAbsent(send);

        expect(charged).toEqual([toALOrderedTrackRateCharge(send, clock.nowMs)]);
        expect(charged[0]?.roomTrack).toBeDefined();
    });

    it('never counts a control on a room track, which is minted but never charged', async () => {
        const clock = createClock();
        const ledger = createLedger({ ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 1 });
        const enveloping: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) =>
            VOLATILE_PLANNER(toALOutboundMessage(msg, normalizeALQosPolicy(msg, {}).effective), authority);
        const { runtime } = createSessionCarrier({ orderedTrackRate: ledger, clock, carrierPlanner: enveloping });
        const roomSend = createRoomSend('room', { orderingKey: 'chat' });
        const control = { ...createAck(), targets: roomSend.targets, ordering: { orderingKey: 'controls' } };

        const result = await runtime.enqueueIfAbsent(control);

        expect(result.verdict.kind).toBe('admitted');
        expect(ledger.readReport(clock.nowMs).roomTracksHeld).toBe(0);
        expect((await runtime.enqueueIfAbsent(roomSend)).verdict).toMatchObject({ kind: 'admitted' });
    });

    it('never counts an unordered room send', async () => {
        const clock = createClock();
        const ledger = createLedger({ ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 1 });
        const { runtime } = createSessionCarrier({ orderedTrackRate: ledger, clock });

        const results = await runtime.enqueueAllIfAbsent(['u-1', 'u-2'].map((name) => createRoomSend(name, {})), null);

        expect(results.map(({ verdict }) => verdict.kind)).toEqual(['admitted', 'admitted']);
        expect(ledger.readReport(clock.nowMs).roomTracksHeld).toBe(0);
    });

    it('judges no hand-over, even at the bound', async () => {
        const clock = createClock();
        const ledger = createLedger({ ...AL_ORDERED_TRACK_RATE_LIMITS, roomTracks: 1 });
        const handedOver = createRoomSend('handed-over', { orderingKey: 'cursor', seq: 1 });
        const ws = createSessionCarrier({
            orderedTrackRate: ledger,
            clock,
            carrier: 'ws',
            handedOverMsgIds: new Set([handedOver.id.msgId])
        });
        await ws.runtime.enqueueIfAbsent(createRoomSend('chat-1', { orderingKey: 'chat' }));

        const handOver = await ws.runtime.enqueueIfAbsent(handedOver);

        expect(handOver.verdict).toMatchObject({ kind: 'admitted' });
        expect(ledger.readReport(clock.nowMs).roomTracksHeld).toBe(1);
    });
});

/** Spends the track's whole burst directly: two `spent` mean the runtime charged it nothing. */
function chargeProbes(ledger: ALOrderedTrackRate, msg: ALMessage, nowMs: number): readonly string[] {
    const charge = toALOrderedTrackRateCharge(msg, nowMs)!;
    return ['probe-1', 'probe-2'].map((msgId) => ledger.charge({ ...charge, msgId }).right ?? 'refused');
}

function createRoomSend(
    name: string,
    ordering: Readonly<{ orderingKey?: string; seq?: number; }>,
    resource: object = { name }
): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: newALRoute('room.chat', ROOM.groupId, name),
        groupRef: ROOM,
        typeId: 'room.chat.v1',
        resource,
        options: { ttlMs: 60_000, ...ordering }
    });
}

function createAck(): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack-1', senderId: SESSION_ID, ts: Date.now(), traceId: 'trace-al-outbound-ordered-track-rate' },
        toTestALAckPayload({
            ackedMsgId: 'received-message',
            fromPeerId: SESSION_ID,
            toPeerId: 'peer-1',
            originPeerId: 'peer-1',
            logicalRecipientPeerId: SESSION_ID,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
}
