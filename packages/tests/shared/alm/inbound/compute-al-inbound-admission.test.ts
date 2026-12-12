import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALServerControlMessage } from '@shared/al-contracts/al-control-type-ids.ts';
import {
    decodeALControlMessage,
    type ALPeerControlMessage
} from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import {
    computeALInboundAdmission,
    computeALInboundBufferedRelease
} from '@shared/alm/inbound/admission/compute-al-inbound-admission.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionStore,
    ALInboundCommitBundle,
    ALInboundPlanner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { readALInboundEffectFacts } from '@shared/alm/inbound/prepare-al-inbound-commit-bundle.ts';
import { toRtcPublicationHandlingPlan } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { Either } from '@shared/resilience/Either.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import {
    INBOUND_TEST_EFFECT_PREPARATION,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID
} from '../inbound-runtime-test-fixture.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const DOWNSTREAM_PEER_IDS = ['downstream-1', 'downstream-2'];
const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };

interface ReceivingPeer {
    readonly planner: ALInboundPlanner;
    readonly canForward: boolean;
}

/** The policy's plan of a peer the publication admission found frozen into the audience but not subscribed. */
function toNotSubscribedPeer(connected: readonly string[]): ReceivingPeer {
    return {
        planner: (msg, _source, observations) =>
            toRtcPublicationHandlingPlan(
                planALMessageHandling(msg, {
                    ...observations,
                    selfPeerId: INBOUND_TEST_SELF_PEER_ID,
                    fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
                    connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID, ...connected],
                    groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID, ...connected],
                    overlayNeighborPeerIds: connected
                }),
                Either.ofRight({ delivery: 'forward-not-subscribed' }),
                INBOUND_TEST_SENDER_PEER_ID
            ),
        canForward: connected.length > 0
    };
}

/** The policy's own plan of a subscribed leaf that is connected to the sender alone. */
const SUBSCRIBED_LEAF: ReceivingPeer = {
    planner: (msg, _source, observations) =>
        planALMessageHandling(msg, {
            ...observations,
            selfPeerId: INBOUND_TEST_SELF_PEER_ID,
            fromPeerId: INBOUND_TEST_SENDER_PEER_ID,
            connectedPeerIds: [INBOUND_TEST_SENDER_PEER_ID],
            groupMemberPeerIds: [INBOUND_TEST_SELF_PEER_ID, INBOUND_TEST_SENDER_PEER_ID]
        }),
    canForward: false
};

const NOT_SUBSCRIBED_LEAF = toNotSubscribedPeer([]);
const NOT_SUBSCRIBED_RELAY = toNotSubscribedPeer(DOWNSTREAM_PEER_IDS);

/** A receipted room multicast whose frozen audience names this peer and the peers below it. */
function createFrozenReceiptedMessage(msgId: string, options: Readonly<{ seq?: number; }> = {}): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: INBOUND_TEST_SENDER_PEER_ID,
            route: { topicId: 'room.feed', resourceId: msgId, contextId: 'room' },
            groupRef: ROOM,
            typeId: 'room.feed.v1',
            resource: { text: msgId },
            options: { reliability: 'at-least-once', ack: 'receiver', ttlMs: 60_000, seq: options.seq }
        }
    );
    return {
        ...message,
        id: { ...message.id, msgId },
        targets: {
            mode: 'multicast',
            groupRef: ROOM,
            recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID, ...DOWNSTREAM_PEER_IDS],
            snapshotVersion: 1
        }
    };
}

/** How a copy reaches the peer: its source, and the observer the peer orders it as. */
interface ArrivalPath {
    readonly source: ALInboundMessageRuntime.Source;
    readonly orderingObserver: ALOrderingObserver;
}

const RTC_ARRIVAL: ArrivalPath = { source: RTC_SOURCE, orderingObserver: 'addressed' };

async function computeArrival(
    store: ALInboundAdmissionStore,
    msg: ALMessage,
    peer: ReceivingPeer,
    { source, orderingObserver }: ArrivalPath = RTC_ARRIVAL
): Promise<ALInboundCommitBundle> {
    const nowMs = Date.now();
    const read = await store.readIncomingMessage({
        selfPeerId: INBOUND_TEST_SELF_PEER_ID,
        orderingObserver,
        msg,
        source,
        nowMs,
        prePlan: peer.planner(msg, source, { nowMs, copy: 'arriving' })
    });
    return computeALInboundAdmission({
        read,
        plan: peer.planner(msg, source, computeALInboundPlanningObservations(read)),
        facts: readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT),
        canForward: peer.canForward,
        recordedParentPresent: true,
        retriedCopyNextHopPeerIds: []
    });
}

async function computeArrivals(msg: ALMessage, peer: ReceivingPeer): Promise<readonly ALInboundCommitBundle[]> {
    const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
    const first = await computeArrival(admissionStore, msg, peer);
    expect(await admissionStore.commitBundle(first)).toBe('committed');
    const retried: ALMessage = { ...msg, forwarding: { nextHopPeerIds: [INBOUND_TEST_SELF_PEER_ID] } };
    return [first, await computeArrival(admissionStore, retried, peer)];
}

function toControls(bundle: ALInboundCommitBundle): readonly ALPeerControlMessage[] {
    return bundle.durableEffects.flatMap((effect) => {
        const control = effect.payload.kind === 'send-control' ? decodeALControlMessage(effect.payload.msg).right : undefined;
        return control === undefined || isALServerControlMessage(control) ? [] : [control];
    });
}

const SELF_NOT_SUBSCRIBED = {
    type: 'nack',
    payload: expect.objectContaining({
        fromPeerId: INBOUND_TEST_SELF_PEER_ID,
        toPeerId: INBOUND_TEST_SENDER_PEER_ID,
        logicalRecipientPeerId: INBOUND_TEST_SELF_PEER_ID,
        reason: 'not-subscribed'
    })
};

/** The hop completion of a peer that delivered nothing: it ends its hop and confirms no recipient. */
const SELF_HOP_COMPLETED = {
    type: 'ack',
    payload: expect.objectContaining({
        fromPeerId: INBOUND_TEST_SELF_PEER_ID,
        toPeerId: INBOUND_TEST_SENDER_PEER_ID,
        logicalRecipientPeerId: INBOUND_TEST_SELF_PEER_ID,
        status: 'subtree-complete-not-subscribed'
    })
};

describe('a frozen recipient that is not subscribed', () => {
    it('answers its hop not-subscribed as a leaf and ends its hop with an ACK that confirms nothing, delivering nothing', async () => {
        const [first] = await computeArrivals(createFrozenReceiptedMessage('leaf'), NOT_SUBSCRIBED_LEAF);

        expect(toControls(first!)).toEqual([SELF_NOT_SUBSCRIBED, SELF_HOP_COMPLETED]);
        expect(first!.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control', 'send-control']);
    });

    it('answers not-subscribed as a relay and forwards, keeping a row whose terminal ACK confirms nothing', async () => {
        const [first] = await computeArrivals(createFrozenReceiptedMessage('relay'), NOT_SUBSCRIBED_RELAY);
        const row = first!.mutations.find((mutation) => mutation.kind === 'set-control-pending');

        expect(toControls(first!)).toEqual([SELF_NOT_SUBSCRIBED]);
        expect(first!.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control', 'forward-message']);
        expect(row?.kind === 'set-control-pending' && row.value.value).toMatchObject({
            status: 'subtree-complete-not-subscribed',
            localReady: true,
            expectedFromPeerIds: DOWNSTREAM_PEER_IDS,
            outsideAudiencePeerIds: []
        });
    });

    it('answers a retried copy as a leaf not-subscribed again and ends its hop again, never confirming itself', async () => {
        const [, retried] = await computeArrivals(createFrozenReceiptedMessage('retried-leaf'), NOT_SUBSCRIBED_LEAF);

        expect(toControls(retried!)).toEqual([SELF_NOT_SUBSCRIBED, SELF_HOP_COMPLETED]);
    });

    it('answers a retried copy as a relay still waiting on its children not-subscribed again and forwards it on', async () => {
        const [, retried] = await computeArrivals(createFrozenReceiptedMessage('retried-relay'), NOT_SUBSCRIBED_RELAY);

        expect(toControls(retried!)).toEqual([SELF_NOT_SUBSCRIBED]);
        expect(retried!.durableEffects.map((effect) => effect.payload.kind)).toEqual(['send-control', 'forward-message']);
    });
});

describe('the gap request number an arrival states', () => {
    it('numbers a gap admission\'s NACK 1, and sends it as the gap\'s one report', async () => {
        const [first] = await computeArrivals(createFrozenReceiptedMessage('gap', { seq: 3 }), SUBSCRIBED_LEAF);

        expect(toGapReports(first!)).toEqual([{ type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }]);
    });

    it('states no number on an expired NACK', async () => {
        const message = createFrozenReceiptedMessage('expired');
        const expired: ALMessage = { ...message, constraints: { ...message.constraints, expiresAtMs: 1 } };
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const bundle = await computeArrival(admissionStore, expired, SUBSCRIBED_LEAF);
        const nacks = toControls(bundle).filter((control) => control.type === 'nack');

        expect(nacks).toEqual([{ type: 'nack', payload: expect.objectContaining({ reason: 'expired' }) }]);
        expect(nacks[0]!.payload).not.toHaveProperty('gapRequestNumber');
    });
});

// D1101: a gap is reported once. An arrival that reveals nothing missing for the first time reports it again only when
// a copy whose arrival reported it can no longer vouch that its renewal still asks: the renewal then covers nothing.
describe('the arrival that reports its track\'s gap', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.UTC(2026, 11, 11, 12));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('reports nothing for a later copy behind a gap a buffered copy reported, and arms no timer', async () => {
        const store = await commitArrivals([ordered('reveals', 3)]);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([]);
        expect(toRenewedRanges(later)).toEqual([]);
    });

    // Ruling "Next arrival restarts (Recommended)": the report's renewal chain ends 10.5 s after it at the latest.
    it('reports nothing for a later copy while the reporting copy\'s renewal chain may still run', async () => {
        const store = await commitArrivals([withLifetime(ordered('reveals', 3), 60_000)]);
        vi.setSystemTime(Date.now() + 10_499);
        const later = await computeArrival(store, withLifetime(ordered('later', 4), 60_000), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([]);
        expect(toRenewedRanges(later)).toEqual([]);
    });

    it('stores the gap it reported on the slot, with the chain ending 10.5 s after the report at the latest', async () => {
        const reportedAtMs = Date.now();
        const reveals = withLifetime(ordered('reveals', 3), 60_000);
        const store = await commitArrivals([reveals]);
        const release = await store.readBufferedRelease({
            trackKey: toALOrderingTrackKey(reveals)!,
            seq: 3,
            nowMs: reportedAtMs
        });

        expect(release?.snapshot.gapReport).toEqual({
            missingRanges: [{ from: 1, to: 2 }],
            chainEndsAtMs: reportedAtMs + 10_500
        });
    });

    it('reports again, and arms a fresh chain, from the first copy once the reporting copy\'s chain has ended, 10.5 s after the report (S1)', async () => {
        const store = await commitArrivals([withLifetime(ordered('reveals', 3), 60_000)]);
        vi.setSystemTime(Date.now() + 10_500);
        const later = await computeArrival(store, withLifetime(ordered('later', 4), 60_000), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
        expect(toRenewedRanges(later)).toEqual([{ from: 1, to: 2 }]);
    });

    it('keeps one chain at a time: the copy after a restarted report reports nothing', async () => {
        const store = await commitArrivals([withLifetime(ordered('reveals', 3), 60_000)]);
        vi.setSystemTime(Date.now() + 20_000);
        expect(
            await store.commitBundle(
                await computeArrival(store, withLifetime(ordered('restarts', 4), 60_000), SUBSCRIBED_LEAF)
            )
        ).toBe('committed');
        vi.setSystemTime(Date.now() + 1_000);
        const after = await computeArrival(store, withLifetime(ordered('after', 5), 60_000), SUBSCRIBED_LEAF);

        expect(toGapReports(after)).toEqual([]);
        expect(toRenewedRanges(after)).toEqual([]);
    });

    it('reports a copy that fills part of the gap by nothing: the renewal asks for what is left', async () => {
        const store = await commitArrivals([ordered('reveals', 5)]);
        const splitting = await computeArrival(store, ordered('splits', 3), SUBSCRIBED_LEAF);

        expect(toGapReports(splitting)).toEqual([]);
        expect(toRenewedRanges(splitting)).toEqual([]);
    });

    // m4: the vouched range is the buffered copy's to ask for; the report names only what this arrival arms.
    it('reports a copy that widens the gap by the new range alone, and arms a timer for it', async () => {
        const store = await commitArrivals([ordered('reveals', 3)]);
        const widening = await computeArrival(store, ordered('widens', 6), SUBSCRIBED_LEAF);

        expect(toGapReports(widening)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 4, to: 5 }] }
        ]);
        expect(toRenewedRanges(widening)).toEqual([{ from: 4, to: 5 }]);
    });

    it('reports again once the copy that revealed the gap is past its deadline, and arms the timers that expired with it', async () => {
        const store = await commitArrivals([withLifetime(ordered('short-lived', 3), 500)]);
        vi.setSystemTime(Date.now() + 500);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
        expect(toRenewedRanges(later)).toEqual([{ from: 1, to: 2 }]);
    });

    // I1: the revealing copy's timers expire with it, so a copy that ends before its first renewal is due vouches for
    // nothing; a later copy that would wait behind its gap asks and keeps the renewal alive.
    it('reports a later copy, and arms the timer, when the copy that reported the gap ends before its first renewal', async () => {
        const store = await commitArrivals([withLifetime(ordered('short-lived', 3), 800)]);
        vi.setSystemTime(Date.now() + 100);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
        expect(toRenewedRanges(later)).toEqual([{ from: 1, to: 2 }]);
    });

    // I2, N1: a reporter vouches while a renewal of its chain is certainly still to come before its timers end.
    it('reports nothing for a later copy while a renewal of the reporter is certainly still due before it ends', async () => {
        const store = await commitArrivals([withLifetime(ordered('lives-past-first', 3), 1_600)]);
        vi.setSystemTime(Date.now() + 100);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([]);
        expect(toRenewedRanges(later)).toEqual([]);
    });

    it.each([
        ['ends when its third request is due at the longest stretch', 4_500, [
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]],
        ['ends just after its third request is due at the longest stretch', 4_501, []]
    ])('at 2.9 s, reports a later copy behind a reporter that %s, or nothing', async (_name, lifetimeMs, expected) => {
        const store = await commitArrivals([withLifetime(ordered('reporter', 3), lifetimeMs)]);
        vi.setSystemTime(Date.now() + 2_900);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual(expected);
    });

    it('reports a later copy at 3.2 s behind a reporter of 5 s, whose next renewal could not come before it ends', async () => {
        const store = await commitArrivals([withLifetime(ordered('reporter', 3), 5_000)]);
        vi.setSystemTime(Date.now() + 3_200);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
    });

    it('reports nothing for a later copy after 7 s while the reporter outlives its chain', async () => {
        const store = await commitArrivals([withLifetime(ordered('lives-through', 3), 10_501)]);
        vi.setSystemTime(Date.now() + 7_100);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([]);
        expect(toRenewedRanges(later)).toEqual([]);
    });

    it('reports a later copy after 7 s behind a reporter that ends exactly as its chain does', async () => {
        const store = await commitArrivals([withLifetime(ordered('ends-with-chain', 3), 10_500)]);
        vi.setSystemTime(Date.now() + 7_100);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
    });

    // Re-review 4, I1: a reporter that outlives the arrival vouches for nothing by that alone. Its chain may already have
    // asked for the last time it can, and then nobody would ask for the arrival's gap again.
    it.each([
        ['3.2 s behind a reporter of 5 s', 5_000, 3_200],
        ['7.1 s behind a reporter of 9 s', 9_000, 7_100]
    ])('reports a later copy at %s that ends before the reporter does', async (_name, lifetimeMs, arrivalMs) => {
        const store = await commitArrivals([withLifetime(ordered('lives-longer', 3), lifetimeMs)]);
        vi.setSystemTime(Date.now() + arrivalMs);
        const later = await computeArrival(store, withLifetime(ordered('later', 4), 1_500), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
        expect(toRenewedRanges(later)).toEqual([{ from: 1, to: 2 }]);
    });

    // At the shortest stretch the third request runs at 3 s exactly, so from then on it is no longer certainly to come.
    it('reports a later copy that arrives as the reporter\'s last possible request is due at the earliest', async () => {
        const store = await commitArrivals([withLifetime(ordered('reporter', 3), 5_000)]);
        vi.setSystemTime(Date.now() + 3_000);
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
    });

    it('reports again a copy behind a buffered copy whose plan reported no gap, which armed no timer', async () => {
        const silent = ordered('silent', 3);
        const store = await commitArrivals([silent], toPeerReportingNoGapFor(silent.id.msgId));
        const later = await computeArrival(store, ordered('later', 4), SUBSCRIBED_LEAF);

        expect(toGapReports(later)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
        expect(toRenewedRanges(later)).toEqual([{ from: 1, to: 2 }]);
    });

    it('reports again the first copy over another carrier than the copy that revealed the gap, whose lane runs its timers', async () => {
        const store = await commitArrivals([ordered('over-rtc', 3)]);
        const firstOverWs = await computeArrival(store, ordered('over-ws', 4), SUBSCRIBED_LEAF, WS_LEG_ARRIVAL);
        expect(await store.commitBundle(firstOverWs)).toBe('committed');
        const secondOverWs = await computeArrival(store, ordered('over-ws-again', 5), SUBSCRIBED_LEAF, WS_LEG_ARRIVAL);

        expect(toGapReports(firstOverWs)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 2 }] }
        ]);
        expect(toRenewedRanges(firstOverWs)).toEqual([{ from: 1, to: 2 }]);
        expect(toGapReports(secondOverWs)).toEqual([]);
    });

    // C1: at the WS server a WS-leg copy names the one send it is owed, its carrier prior, so a copy below the held
    // ones names a missing send no held copy asked for.
    it('at the WS server, reports and arms the send a copy below the held one is owed', async () => {
        const store = await commitArrivals([fromWsLeg('three', 3, 2)], SUBSCRIBED_LEAF, WS_SERVER_ARRIVAL);
        const two = await computeArrival(store, fromWsLeg('two', 2, 1), SUBSCRIBED_LEAF, WS_SERVER_ARRIVAL);

        expect(toGapReports(two)).toEqual([
            { type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 1, to: 1 }] }
        ]);
        expect(toRenewedRanges(two)).toEqual([{ from: 1, to: 1 }]);
    });

    it('at the WS server, at a position, reports each owed send once as the stream walks back to it', async () => {
        const store = await commitArrivals([fromWsLeg('one', 1, 0)], SUBSCRIBED_LEAF, WS_SERVER_ARRIVAL);
        const six = await computeArrival(store, fromWsLeg('six', 6, 5), SUBSCRIBED_LEAF, WS_SERVER_ARRIVAL);
        expect(await store.commitBundle(six)).toBe('committed');
        const five = await computeArrival(store, fromWsLeg('five', 5, 4), SUBSCRIBED_LEAF, WS_SERVER_ARRIVAL);
        expect(await store.commitBundle(five)).toBe('committed');
        const seven = await computeArrival(store, fromWsLeg('seven', 7, 6), SUBSCRIBED_LEAF, WS_SERVER_ARRIVAL);

        expect([six, five, seven].map(toGapReports)).toEqual([
            [{ type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 5, to: 5 }] }],
            [{ type: 'nack', reason: 'gap', gapRequestNumber: 1, missingRanges: [{ from: 4, to: 4 }] }],
            []
        ]);
        expect([six, five, seven].map(toRenewedRanges)).toEqual([[{ from: 5, to: 5 }], [{ from: 4, to: 4 }], []]);
    });

    it('asks by a repair request beside an overloaded copy\'s NACK only for, and naming only, a range no buffered copy reported', async () => {
        const store = await commitArrivals([ordered('reveals', 3)]);
        const opensNothing = await computeArrival(store, ordered('overloaded-inside', 4), OVERLOADED_LEAF);
        const opensMore = await computeArrival(store, ordered('overloaded-beyond', 6), OVERLOADED_LEAF);

        expect(toGapReports(opensNothing)).toEqual([]);
        expect(toGapReports(opensMore)).toEqual([
            { type: 'repair', reason: 'missing-seq', gapRequestNumber: 1, missingRanges: [{ from: 4, to: 5 }] }
        ]);
    });
});

// R20 case 3, after the completion: the owner row a release rewrites states whether it hands the application the
// message. A planner that is not told of the supersedence plans a delivery the release itself finds superseded.
describe('the owner row a buffered release writes', () => {
    function toLatestWins(message: ALMessage, replacesMsgId?: string): ALMessage {
        return {
            ...message,
            qos: { ...message.qos, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'feed-latest', replacesMsgId } } }
        };
    }

    it('states that a release its supersedence key replaced since the hold delivers nothing', async () => {
        const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
        const held = toLatestWins(createFrozenReceiptedMessage('superseded-held', { seq: 2 }));
        const arrivals = [
            held,
            toLatestWins(createFrozenReceiptedMessage('superseded-replacing'), held.id.msgId),
            createFrozenReceiptedMessage('superseded-predecessor', { seq: 1 })
        ];
        for (const msg of arrivals) {
            expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, SUBSCRIBED_LEAF))).toBe('committed');
        }
        const nowMs = Date.now();
        const read = await admissionStore.readBufferedRelease({ trackKey: toALOrderingTrackKey(held)!, seq: 2, nowMs });

        const release = computeALInboundBufferedRelease({
            read: read!,
            plan: SUBSCRIBED_LEAF.planner(held, RTC_SOURCE, { nowMs, copy: 'admitted' }),
            facts: readALInboundEffectFacts(nowMs, INBOUND_TEST_EFFECT_PREPARATION, () => AL_GAP_NACK_RELAY_HOP_LIMIT)
        });

        expect(release.localDelivery).toBeUndefined();
        expect(release.mutations.find((mutation) => mutation.kind === 'set-msg-owner')).toMatchObject({
            value: { msgId: 'superseded-held', deliveredLocally: false }
        });
    });
});

/** A receipted copy on the sender's one ordered track, numbered `seq`. */
function ordered(msgId: string, seq: number): ALMessage {
    const message = createFrozenReceiptedMessage(msgId, { seq });
    return { ...message, ordering: { ...message.ordering!, orderingKey: 'feed' } };
}

/** The copy the sender handed to the WS server, which names the one earlier send it is owed: its carrier prior. */
function fromWsLeg(msgId: string, seq: number, carrierPriorSeq: number): ALMessage {
    const message = ordered(msgId, seq);
    return {
        ...message,
        ordering: { orderingKey: 'feed', epoch: 0, seq, priorSeqByRecipient: {}, originPriorSeqByRecipient: {}, carrierPriorSeq }
    };
}

/** A copy the WS server handed this page. */
const WS_LEG_ARRIVAL: ArrivalPath = { source: { kind: 'trusted-server' }, orderingObserver: 'addressed' };

/** A copy a client sent the WS server, which observes every track. */
const WS_SERVER_ARRIVAL: ArrivalPath = {
    source: {
        kind: 'ws-client',
        peerId: INBOUND_TEST_SENDER_PEER_ID,
        authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' }
    },
    orderingObserver: 'every-track'
};

function withLifetime(msg: ALMessage, lifetimeMs: number): ALMessage {
    return { ...msg, constraints: { ...msg.constraints, expiresAtMs: Date.now() + lifetimeMs } };
}

/**
 * The subscribed leaf, overloaded by the time it plans the copy it read: its final plan refuses the copy `overloaded`,
 * so the gap the copy's track shows goes with no gap NACK.
 */
const OVERLOADED_LEAF: ReceivingPeer = {
    planner: (msg, source, observations) => {
        const plan = SUBSCRIBED_LEAF.planner(msg, source, observations);
        return observations.orderingObservation === undefined ? plan : {
            ...plan,
            dropReason: 'Node overloaded and congestion policy rejects handling',
            dropReasonCode: 'overloaded',
            localDelivery: { ...plan.localDelivery, enabled: false, deferred: false },
            nack: { enabled: true, toPeerId: INBOUND_TEST_SENDER_PEER_ID, reason: 'overloaded', missingRanges: [] },
            repair: { enabled: false, algo: 'none' }
        };
    },
    canForward: false
};

/** The subscribed leaf, except that its plan of `msgId` names no NACK, as a copy whose plan repairs no gap. */
function toPeerReportingNoGapFor(msgId: string): ReceivingPeer {
    return {
        planner: (msg, source, observations) => {
            const plan = SUBSCRIBED_LEAF.planner(msg, source, observations);
            return msg.id.msgId === msgId ? { ...plan, nack: { enabled: false, missingRanges: [] } } : plan;
        },
        canForward: false
    };
}

async function commitArrivals(
    arrivals: readonly ALMessage[],
    peer: ReceivingPeer = SUBSCRIBED_LEAF,
    path: ArrivalPath = RTC_ARRIVAL
): Promise<ALInboundAdmissionStore> {
    const { admissionStore } = createDefaultInMemoryALInboundRuntimeStores();
    for (const msg of arrivals) {
        expect(await admissionStore.commitBundle(await computeArrival(admissionStore, msg, peer, path))).toBe('committed');
    }
    return admissionStore;
}

/** Every control of the bundle that asks for a gap: a gap NACK or a `missing-seq` request. */
function toGapReports(bundle: ALInboundCommitBundle) {
    return toControls(bundle).flatMap((control) => {
        const asksGap = control.type === 'nack' ? control.payload.reason === 'gap' : control.type === 'repair' &&
            control.payload.reason === 'missing-seq';
        return asksGap && control.type !== 'ack'
            ? [{
                type: control.type,
                reason: control.payload.reason,
                gapRequestNumber: control.payload.gapRequestNumber,
                missingRanges: control.payload.missingRanges
            }]
            : [];
    });
}

/** The range of each renewal timer the bundle arms. */
function toRenewedRanges(bundle: ALInboundCommitBundle) {
    return bundle.durableEffects.flatMap((effect) => effect.payload.kind === 'renew-gap' ? [effect.payload.range] : []);
}
