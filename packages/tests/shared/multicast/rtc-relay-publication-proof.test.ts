import { Temporal } from '@js-temporal/polyfill';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { BROWSER_STATE_CACHE_TTL_MS } from '@shared-web/browser/state-cache/initialise-browser-cache-repositories.ts';
import { newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_REPAIR_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import { toALPublicationProofSigningInput } from '@shared/al-contracts/publication-proof/al-publication-proof.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { NotReadyException } from '@shared/queuebox/resource-inbox/not-ready-exception.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { toWsQueueBoxServerRecipientCopy } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { UNAVAILABLE_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { toTestALIdOfSender } from '../to-test-al-id-of-sender.ts';
import { createRtcGrantedTopicsFixture } from './rtc-granted-topic-reader-fixtures.ts';
import {
    createOriginOverlay,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import {
    createFrozenGrantedMulticast,
    PUBLICATION_TOPIC_ID,
    PUBLISH_AND_SUBSCRIBE,
    PUBLISH_ONLY,
    signPublication,
    SUBSCRIBE_ONLY
} from './rtc-publication-proof-fixtures.ts';
import {
    createOriginRelayChain,
    GRANTED_TYPE_ID,
    publishOrderedFromOrigin,
    toGrantsSnapshot,
    type OriginRelayChain
} from './rtc-relay-chain-test-support.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture, NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

/** The origin's publish grant is revoked: it may still subscribe. */
const PUBLISH_REVOKED = { a: SUBSCRIBE_ONLY };

interface RelayHopInput {
    readonly selfPeerId: 'r' | 'c';
    readonly snapshot?: GroupSnapshot;
    readonly crypto?: PublicationCrypto;
    readonly subscribed?: boolean;
    readonly groupCacheTtlMs?: number;
    /** The topic the relay's page reads as granted; absent, the room feed topic. */
    readonly grantedTopicId?: string;
    /** The receiver session's QoS provider; absent, the carrier's capabilities alone. */
    readonly qosProvider?: ALQosInputProvider;
}

/** One granted room multicast an origin admits. */
interface GrantedPublicationInput {
    readonly resourceId: string;
    readonly ack: 'none' | 'receiver';
    /** A `durable` publication waits out a carrier gap in the outbox. */
    readonly durability: 'volatile' | 'durable';
}

/** A granted topic outside the `room.` prefix: room admission alone never refuses a frame on it that names no room. */
const APP_TOPIC_ID = 'app.granted-feed';

const GRANTS_WITH_UNSUBSCRIBED_RELAY = { a: PUBLISH_AND_SUBSCRIBE, c: SUBSCRIBE_ONLY } as const;

/** The relay is a frozen recipient too, so its receipt obligation lets it ask the origin for a repair. */
const GRANTS_WITH_SUBSCRIBED_RELAY = { ...GRANTS_WITH_UNSUBSCRIBED_RELAY, r: SUBSCRIBE_ONLY } as const;

const MEMBERS_TYPE_ID = 'room.chat.v1';

/** The accepted layout of the leaf origin: `a` with `r` and `c` as its leaves. */
const LEAF_LAYOUT = { a: ['r', 'c'], r: ['a'], c: ['a'] };

/** The receipt window of an `at-least-once` send, after which its origin retries what is unconfirmed. */
const ACK_TIMEOUT_MS = 2_000;

describe('a granted RTC publication at its relays and receivers', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each([100_999, 101_000])('applies one signed deadline on RTC and the WS recipient copy at %i', async (now) => {
        vi.setSystemTime(100_000);
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const rtc = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const frozen = createFrozenGrantedMulticast({
            senderId: 'a',
            resourceId: 'both-carriers',
            recipientPeerIds: ['r'],
            snapshotVersion: 3
        });
        const signed = await signPublication(chain.keys.a!, { ...frozen, constraints: { expiresAtMs: 101_000 } });
        const copy = toWsQueueBoxServerRecipientCopy({ message: signed, recipientPeerId: 'r', sentPositions: null }).right!;
        const creationNow = () => Temporal.Instant.fromEpochMilliseconds(now);
        const ws = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            nowEpochMs: () => now,
            creationNow,
            outbox: new InMemoryQueueBox(undefined, creationNow),
            socket: new JsonWebSocketClient('ws://clock-test', createPassThroughTransportFaultPort()),
            sessionId: 'r',
            serverPeerId: 'server',
            qosProvider: {}
        });
        onTestFinished(() => ws.close());
        const wsDeliveries: string[] = [];
        ws.onAllInboxMessagesDo({
            onMessage: async (message) => {
                wsDeliveries.push(message.id.msgId);
            }
        });
        vi.setSystemTime(now);
        await rtc.receive(signed, 'a');
        const admitted = await ws.acceptIncomingMessage(copy);
        await vi.advanceTimersByTimeAsync(0);
        const expected = now < 101_000 ? [signed.id.msgId] : [];
        expect(rtc.delivered.map((message) => message.id.msgId)).toEqual(expected);
        expect(admitted.right?.kind).toBe(expected.length ? 'admitted' : 'not-admitted');
        await vi.waitFor(() => expect(wsDeliveries).toEqual(expected));
    });

    it('forwards at a relay without subscribe, delivering nothing there, and the copy verifies at the next hop', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const receiver = createRelayHop(chain, { selfPeerId: 'c', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        await relay.receive(signed, 'a');
        const forwarded = await relay.readSent('c');
        await receiver.receive(forwarded[0]!, 'r');

        expect(relay.delivered).toEqual([]);
        expect(forwarded).toHaveLength(1);
        expect(forwarded[0]!.proof).toEqual(signed.proof);
        expect(toALPublicationProofSigningInput(forwarded[0]!)).toBe(toALPublicationProofSigningInput(signed));
        expect(receiver.delivered.map((message) => message.id.msgId)).toEqual([signed.id.msgId]);
    });

    it('forwards at a frozen recipient whose subscribe was revoked after the freeze, delivering nothing there', async () => {
        // The origin froze `r` into the audience, so only the relay's own grant check keeps the frame from its application.
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const receiver = createRelayHop(chain, { selfPeerId: 'c', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        relay.acceptSnapshot(toSubscribeRevokedSnapshot(chain, 'r'));
        await relay.receive(signed, 'a');
        const forwarded = await relay.readSent('c');
        await receiver.receive(forwarded[0]!, 'r');

        expect(signed.targets).toMatchObject({ recipientPeerIds: expect.arrayContaining(['r']) });
        expect(relay.delivered).toEqual([]);
        expect(forwarded).toHaveLength(1);
        expect(toALPublicationProofSigningInput(forwarded[0]!)).toBe(toALPublicationProofSigningInput(signed));
        expect(receiver.delivered.map((message) => message.id.msgId)).toEqual([signed.id.msgId]);
    });

    it('forwards a recorded track at a pure relay 300 sequences past anything it saw, observing nothing of it', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r' });
        const receiver = createRelayHop(chain, { selfPeerId: 'c', subscribed: true });
        const first = await publishOrderedFromOrigin({ origin: chain.origin, seq: 1 });
        const far = await publishOrderedFromOrigin({ origin: chain.origin, seq: 301 });

        await relay.receive(first, 'a');
        await relay.receive(far, 'a');
        const forwarded = await relay.readSent('c');
        for (const copy of forwarded) {
            await receiver.receive(copy, 'r');
        }

        expect(forwarded.map((copy) => copy.ordering)).toEqual([first.ordering, far.ordering]);
        expect(far.ordering?.priorSeqByRecipient).toEqual({ c: 1 });
        expect(relay.diagnostics.filter((event) => event.kind === 'ordering-position')).toEqual([]);
        expect(receiver.delivered.map((message) => message.ordering?.seq)).toEqual([1, 301]);
    });

    it('only forwards at a publisher-only relay, and delivers at a subscribed one only while its token is active', async () => {
        const chain = await createOriginRelayChain({ a: PUBLISH_AND_SUBSCRIBE, r: PUBLISH_ONLY, c: SUBSCRIBE_ONLY });
        const publisherOnly = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const pending = createRelayHop(chain, { selfPeerId: 'c', subscribed: false });
        const active = createRelayHop(chain, { selfPeerId: 'c', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        await publisherOnly.receive(signed, 'a');
        const forwarded = (await publisherOnly.readSent('c'))[0]!;
        await pending.receive(forwarded, 'r');
        await active.receive(forwarded, 'r');

        expect([publisherOnly.delivered.length, pending.delivered.length, active.delivered.length]).toEqual([0, 0, 1]);
    });

    it('drops a frame whose senderId is forged to another member at the first relay, never forwarding it', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        await relay.receive({ ...signed, id: toTestALIdOfSender(signed.id, 'c') }, 'a');

        expect(await relay.readSent('c')).toEqual([]);
        expect(relay.delivered).toEqual([]);
        expect(readAdmissionReasons(relay)).toEqual(['not-yet-in-sync: unknown-key']);
    });

    it('drops a frame forged to another member under that member\'s registered key id as invalid-signature, never forwarding it', async () => {
        // `c` may publish and the relay subscribes, so the signature alone stands between this frame and both effects.
        const chain = await createOriginRelayChain({ ...GRANTS_WITH_SUBSCRIBED_RELAY, c: PUBLISH_AND_SUBSCRIBE });
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        await relay.receive({
            ...signed,
            id: toTestALIdOfSender(signed.id, 'c'),
            proof: { ...signed.proof!, keyId: chain.keys.c!.keyPair.keyId }
        }, 'a');

        expect(await relay.readSent('c')).toEqual([]);
        expect(relay.delivered).toEqual([]);
        expect(readAdmissionReasons(relay)).toEqual(['unauthorized: invalid-signature']);
    });

    it.each<[string, (message: ALMessage) => ALMessage['targets']]>([
        ['a unicast', () => ({ mode: 'unicast', toPeerId: 'r' })],
        ['a world broadcast', () => ({ mode: 'broadcast', scope: 'world' })]
    ])('drops %s naming no room on a granted app topic as unbound, never delivering or forwarding it', async (_name, toTargets) => {
        const chain = await createOriginRelayChain({ ...GRANTS_WITH_UNSUBSCRIBED_RELAY, r: SUBSCRIBE_ONLY });
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true, grantedTopicId: APP_TOPIC_ID });
        const forged = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: APP_TOPIC_ID, resourceId: 'forged-1', contextId: ORIGIN_ROOM.groupId },
                toPeerId: 'r',
                typeId: GRANTED_TYPE_ID,
                resource: { text: 'forged' },
                options: { ttlMs: 30_000, traceId: 'trace-forged' }
            }
        );

        await relay.receive({ ...forged, targets: toTargets(forged) }, 'a');

        expect([relay.delivered, await relay.readSent('c')]).toEqual([[], []]);
        expect(readAdmissionReasons(relay)).toEqual(['unauthorized: unbound-target']);
    });

    it('drops a frame without a proof at the first hop', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const { proof: _proof, ...unsigned } = await publishFromOrigin(chain, 'feed-1');

        await relay.receive(unsigned, 'a');

        expect(await relay.readSent('c')).toEqual([]);
        expect(readAdmissionReasons(relay)).toEqual(['unauthorized: missing-proof']);
    });

    it('drops a frame its publisher signed before a revoke the relay has since observed', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        relay.acceptSnapshot(toGrantsSnapshot(chain.snapshot, 4, PUBLISH_REVOKED));
        await relay.receive(signed, 'a');

        expect(await relay.readSent('c')).toEqual([]);
        expect(readAdmissionReasons(relay)).toEqual(['unauthorized: no-publish-grant']);
    });

    it('drops every granted frame at a keyless relay: it verifies none, so it neither delivers nor forwards', async () => {
        const chain = await createOriginRelayChain({ ...GRANTS_WITH_UNSUBSCRIBED_RELAY, r: SUBSCRIBE_ONLY });
        const relay = createRelayHop(chain, { selfPeerId: 'r', crypto: UNAVAILABLE_PUBLICATION_CRYPTO, subscribed: true });

        await relay.receive(await publishFromOrigin(chain, 'feed-1'), 'a');
        await relay.receive(await publishFromOrigin(chain, 'feed-2'), 'a');

        expect([relay.delivered, await relay.readSent('c')]).toEqual([[], []]);
        expect(readAdmissionReasons(relay)).toEqual(['unauthorized: invalid-signature', 'unauthorized: invalid-signature']);
    });

    it('re-sends a retried copy whose signing input is byte-identical and which verifies at the next hop', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const receiver = createRelayHop(chain, { selfPeerId: 'c', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');
        await relay.receive(signed, 'a');

        // A retried copy is planned from the stored row: another object than the one the relay verified at ingress.
        await relay.forwardRetriedCopy({
            msg: structuredClone(signed),
            fromPeerId: 'a',
            toPeerIds: ['c'],
            attemptIdentity: 'retry-feed-1'
        });
        const [, retried] = await relay.readSent('c');
        await receiver.receive(retried!, 'r');

        expect(toALPublicationProofSigningInput(retried!)).toBe(toALPublicationProofSigningInput(signed));
        expect(retried!.proof).toEqual(signed.proof);
        expect(receiver.delivered.map((message) => message.id.msgId)).toEqual([signed.id.msgId]);
    });

    it('keeps the signed expiry of a frame whose receiver computes an earlier deadline, so it still verifies and delivers', async () => {
        const chain = await createOriginRelayChain({ ...GRANTS_WITH_UNSUBSCRIBED_RELAY, r: SUBSCRIBE_ONLY });
        // The receiver cannot honour the origin's `expires-at`: it falls back to `fresh-until` over the unsigned audit time.
        const relay = createRelayHop(chain, {
            selfPeerId: 'r',
            subscribed: true,
            qosProvider: { capabilitiesForMessage: () => ({ supportedExpiry: ['fresh-until'] }) }
        });
        const signed = await publishFromOrigin(chain, 'feed-1');
        // An upstream hop stamps an earlier audit time, which the proof excludes: the receiver's deadline falls first.
        const restamped: ALMessage = { ...signed, audit: { ...signed.audit, createdTs: signed.id.ts - 40_000 } };

        await relay.receive(restamped, 'a');
        const forwarded = await relay.readSent('c');

        expect(readAdmissionReasons(relay)).toEqual(['admitted']);
        expect(relay.delivered.map((message) => message.id.msgId)).toEqual([signed.id.msgId]);
        expect(forwarded.map((message) => toALPublicationProofSigningInput(message))).toEqual([
            toALPublicationProofSigningInput(signed)
        ]);
    });

    it('delivers and forwards a members-topic frame its origin signed, reading no grant and no token of the relay', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: false });
        const members = await signPublication(chain.keys.a!, createMembersTransportCopy());

        await relay.receive(members, 'a');

        expect(relay.delivered.map((message) => message.id.msgId)).toEqual([members.id.msgId]);
        expect((await relay.readSent('c')).map((message) => message.proof)).toEqual([members.proof]);
    });

    it('drops a members-topic frame without a proof at the first hop, unauthorized: every room send is judged by proof', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: false });

        await relay.receive(createMembersTransportCopy(), 'a');

        expect([relay.delivered, await relay.readSent('c'), await relay.readSent('a')]).toEqual([[], [], []]);
        expect(readAdmissionReasons(relay, MEMBERS_TYPE_ID)).toEqual(['unauthorized: missing-proof']);
    });

    it('drops a members-topic frame carrying another frame\'s proof at the first hop, unauthorized: it never forwards or answers it', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: false });
        const signed = await publishFromOrigin(chain, 'feed-1');

        await relay.receive({ ...createMembersTransportCopy(), proof: signed.proof }, 'a');

        expect([relay.delivered, await relay.readSent('c'), await relay.readSent('a')]).toEqual([[], [], []]);
        expect(readAdmissionReasons(relay, MEMBERS_TYPE_ID)).toEqual(['unauthorized: invalid-signature']);
    });

    it('keeps a snapshot readable for its cache TTL: delivered a second before it lapses, dropped no-authority a second after', async () => {
        const chain = await createOriginRelayChain({ ...GRANTS_WITH_UNSUBSCRIBED_RELAY, r: SUBSCRIBE_ONLY });
        const relay = createRelayHop(chain, {
            selfPeerId: 'r',
            subscribed: true,
            groupCacheTtlMs: BROWSER_STATE_CACHE_TTL_MS
        });

        await vi.advanceTimersByTimeAsync(BROWSER_STATE_CACHE_TTL_MS - 1_000);
        await relay.receive(await publishFromOrigin(chain, 'feed-before'), 'a');
        await vi.advanceTimersByTimeAsync(2_000);
        await relay.receive(await publishFromOrigin(chain, 'feed-after'), 'a');

        expect(relay.delivered.map((message) => message.route.resourceId)).toEqual(['feed-before']);
        expect(readAdmissionReasons(relay)).toEqual(['admitted', 'unauthorized: no-authority']);
    });

    it.each(['replan', 'dequeue'] as const)(
        'plans no re-send at %s of a frame its origin signed before its publish was revoked: a drop no-publish-grant',
        async (stage) => {
            const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
            const admitted = await admitAtOrigin(chain, 'feed-1', 'none');

            chain.origin.groups.accept('room', toGrantsSnapshot(chain.snapshot, 4, PUBLISH_REVOKED));
            // The stage planner is the manager's own; element access reaches it without widening its type.
            const plan = chain.origin.manager['planOutgoingMessage'](admitted.message, stage);

            expect(plan).toMatchObject({ dropReasonCode: 'no-publish-grant', preparedMessages: [] });
        }
    );

    it('leaves a stored signed frame whose origin holds no room snapshot to the room-authority planning, never refusing it', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const origin = createLeafOrigin(chain);
        const volatile = await admitAt(origin, { resourceId: 'feed-volatile', ack: 'none', durability: 'volatile' });
        const durable = await admitAt(origin, { resourceId: 'feed-durable', ack: 'receiver', durability: 'durable' });

        origin.groups.delete('room');
        // The stage planner is the manager's own; element access reaches it without widening its type.
        const replan = origin.manager['planOutgoingMessage'](volatile.message, 'replan');

        // A carrier gap is answered as for any stored send: a volatile one has no route, a held one waits.
        expect(replan.dropReasonCode).toBe('no-route');
        expect(() => origin.manager['planOutgoingMessage'](durable.message, 'dequeue')).toThrow(NotReadyException);
    });

    it('keeps the receipt of a signed frame whose origin lost its room snapshot, stating no refusal at its retry', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const origin = createLeafOrigin(chain);
        const admitted = await admitAt(origin, { resourceId: 'feed-1', ack: 'receiver', durability: 'volatile' });

        origin.groups.delete('room');
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(origin.settlements.filter((settlement) => settlement.kind === 'admission')).toEqual([]);
        expect(await origin.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: admitted.message.id.msgId }))
            .toBeDefined();
    });

    it('ends a held signed frame rejected no-publish-grant at its dequeue after its origin\'s publish was revoked, sending nothing', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const origin = createLeafOrigin(chain);
        origin.overlays.delete('room');
        const held = await admitAt(origin, { resourceId: 'feed-1', ack: 'receiver', durability: 'durable' });

        origin.groups.accept('room', toGrantsSnapshot(chain.snapshot, 4, PUBLISH_REVOKED));
        origin.overlays.accept('room', createOriginOverlay(['r', 'c'], LEAF_LAYOUT));
        await vi.advanceTimersByTimeAsync(500);

        expect(held.verdict).toMatchObject({ kind: 'admitted', queuedAttempts: 0 });
        expect([origin.channels.r!.sent, origin.channels.c!.sent]).toEqual([[], []]);
        expect(origin.settlements.filter((settlement) => settlement.kind === 'admission').map(({ verdict }) => verdict)).toEqual([
            expect.objectContaining({ kind: 'refused', reason: 'no-publish-grant' })
        ]);
    });

    it.each<[string, (chain: OriginRelayChain) => GroupSnapshot, 'committed' | 'not-handled', number]>([
        ['while both still hold their grants', (chain) => chain.snapshot, 'committed', 1],
        ['after the origin\'s publish was revoked', (chain) => toGrantsSnapshot(chain.snapshot, 4, PUBLISH_REVOKED), 'not-handled', 0],
        ['after the requester\'s subscribe was revoked', (chain) => toSubscribeRevokedSnapshot(chain, 'r'), 'not-handled', 0]
    ])('answers a frozen recipient\'s repair control for a signed frame %s with the outcome and copies named', async (_name, toSnapshot, kind, copies) => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const admitted = await admitAtOrigin(chain, 'feed-1', 'receiver');
        const sentBefore = chain.origin.channels.r!.sent.length;

        chain.origin.groups.accept('room', toSnapshot(chain));
        const result = await chain.origin.manager.acceptControlMessage(toRepairControl(admitted.message, 'r'));
        await vi.advanceTimersByTimeAsync(0);

        expect(result.kind).toBe(kind);
        expect(chain.origin.channels.r!.sent.slice(sentBefore).map((sent) => sent.proof)).toEqual(
            Array.from({ length: copies }, () => admitted.message.proof)
        );
    });

    it('retries an unconfirmed receipt only toward the frozen recipients the origin\'s snapshot still lets subscribe', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const origin = createLeafOrigin(chain);
        const admitted = await admitAt(origin, { resourceId: 'feed-1', ack: 'receiver', durability: 'volatile' });

        origin.groups.accept('room', toSubscribeRevokedSnapshot(chain, 'c'));
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(admitted.message.targets).toMatchObject({ recipientPeerIds: ['r', 'c'] });
        expect([origin.channels.r!.sent.length, origin.channels.c!.sent.length]).toEqual([2, 1]);
    });

    it('ends a revoked origin\'s signed frame rejected no-publish-grant at its next retry, keeping its receipt row and re-sending nothing', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const origin = createLeafOrigin(chain);
        const admitted = await admitAt(origin, { resourceId: 'feed-1', ack: 'receiver', durability: 'volatile' });

        origin.groups.accept('room', toGrantsSnapshot(chain.snapshot, 4, PUBLISH_REVOKED));
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect([origin.channels.r!.sent.length, origin.channels.c!.sent.length]).toEqual([1, 1]);
        // The admission's own verdict is the enqueue result, which the browser dispatch states; the runtime states the end.
        expect(origin.settlements.filter((settlement) => settlement.kind === 'admission').map(({ verdict }) => verdict)).toEqual([
            expect.objectContaining({ kind: 'refused', reason: 'no-publish-grant' })
        ]);
        expect(await origin.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: admitted.message.id.msgId }))
            .toMatchObject({ mode: 'receiver', ackedPeerIds: [] });
        expect((await origin.resources.admissionStore.readStoredMessage(admitted.message.id.msgId))?.ended).toBe(true);
    });

    it('refuses an expired stored copy of a signed frame at the native send: no submission after the signed deadline', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_SUBSCRIBED_RELAY);
        const admitted = await admitAtOrigin(chain, 'feed-1', 'none');
        const copy = chain.origin.channels.r!.sent[0]!;
        const expiresAtMs = admitted.message.constraints!.expiresAtMs!;

        vi.setSystemTime(expiresAtMs);
        // The native send is the manager's own; element access reaches it without widening its type.
        const sent = await chain.origin.manager['sendPreparedMessage'](
            copy,
            {
                canonicalMessage: admitted.message,
                sentPositions: null,
                signal: new AbortController().signal,
                expiresAtMs,
                plannedAtMs: Date.now(),
                firstAttempt: true,
                getLeaseUntilMs: () => Infinity
            },
            null
        );

        expect(sent).toMatchObject({ status: 'expired', submissionAttempted: false });
        expect(chain.origin.channels.r!.sent).toEqual([copy]);
    });

    it('refuses a repair control that arrives on another peer\'s channel than its sender\'s: unauthorized, nothing served', async () => {
        const chain = await createOriginRelayChain(GRANTS_WITH_UNSUBSCRIBED_RELAY);
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1', 'receiver');
        await relay.receive(signed, 'a');

        // `c` names itself as the sender, but the frame arrives on the channel of `a`, the relay's other neighbour.
        await relay.receive(toRepairControl(signed, 'c', 'r'), 'a');

        expect(await relay.readSent('c')).toHaveLength(1);
        expect(readAdmissionReasons(relay, AL_CONTROL_REPAIR_TYPE_ID)).toEqual(['unauthorized']);
    });

    it('emits no inbound diagnostic that carries the payload resource', async () => {
        const chain = await createOriginRelayChain({ ...GRANTS_WITH_UNSUBSCRIBED_RELAY, r: SUBSCRIBE_ONLY });
        const relay = createRelayHop(chain, { selfPeerId: 'r', subscribed: true });
        const signed = await publishFromOrigin(chain, 'feed-1');

        await relay.receive(signed, 'a');
        await relay.receive({ ...signed, id: { ...signed.id, msgId: 'forged-1' } }, 'a');

        expect(relay.diagnostics.length).toBeGreaterThan(0);
        expect(JSON.stringify(relay.diagnostics)).not.toContain(signed.payload.resource);
    });
});

function createRelayHop(chain: OriginRelayChain, input: RelayHopInput): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: input.selfPeerId,
        snapshot: input.snapshot ?? chain.snapshot,
        neighbourPeerIds: input.selfPeerId === 'r' ? ['a', 'c'] : ['r'],
        grantedTopics: createRtcGrantedTopicsFixture([input.grantedTopicId ?? PUBLICATION_TOPIC_ID]),
        publicationCrypto: input.crypto ?? chain.keys[input.selfPeerId],
        topicSubscriptions: input.subscribed
            ? createRtcTopicSubscriptionsFixture([PUBLICATION_TOPIC_ID])
            : NO_RTC_TOPIC_SUBSCRIPTIONS,
        groupCacheTtlMs: input.groupCacheTtlMs,
        qosProvider: input.qosProvider
    });
}

/** The transport copy the signing origin sends `r` for one granted room multicast. */
async function publishFromOrigin(chain: OriginRelayChain, resourceId: string, ack: 'none' | 'receiver' = 'none'): Promise<ALMessage> {
    const sentBefore = chain.origin.channels.r!.sent.length;
    await admitAtOrigin(chain, resourceId, ack);
    return chain.origin.channels.r!.sent[sentBefore]!;
}

/** The signing origin's admission of one granted room multicast, its stored signed message included. */
async function admitAtOrigin(chain: OriginRelayChain, resourceId: string, ack: 'none' | 'receiver'): Promise<ALOutboundEnqueueResult> {
    return await admitAt(chain.origin, { resourceId, ack, durability: 'volatile' });
}

/** The chain's origin `a` with both `r` and `c` as its direct next hops, each a leaf of its accepted layout. */
function createLeafOrigin(chain: OriginRelayChain): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({
        snapshot: chain.snapshot,
        nextHopPeerIds: ['r', 'c'],
        nextHopsBySessionId: LEAF_LAYOUT,
        grantedTopics: createRtcGrantedTopicsFixture([PUBLICATION_TOPIC_ID]),
        publicationCrypto: chain.keys.a
    });
}

/** The origin's admission of one granted room multicast; a `durable` one waits out a carrier gap in the outbox. */
async function admitAt(
    origin: RtcOriginOverlayFixture,
    { resourceId, ack, durability }: GrantedPublicationInput
): Promise<ALOutboundEnqueueResult> {
    const admitted = await origin.manager.enqueueLegIfAbsent(
        newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: PUBLICATION_TOPIC_ID, resourceId, contextId: ORIGIN_ROOM.groupId },
                groupRef: ORIGIN_ROOM,
                typeId: GRANTED_TYPE_ID,
                resource: { text: `feed ${resourceId}` },
                options: {
                    ack,
                    reliability: ack === 'none' ? 'best-effort' : 'at-least-once',
                    ttlMs: 30_000,
                    traceId: `trace-${resourceId}`,
                    ...(durability === 'durable' ? { qos: { durability: { algo: 'local-outbox' } } } : {})
                }
            }
        ),
        'hold'
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    return admitted;
}

/** A recipient's request that `toPeerId`, the hop it received `message` from, send its copy again. */
function toRepairControl(message: ALMessage, fromPeerId: string, toPeerId = 'a'): ALMessage {
    return newALRepairControlMessage(
        { v: 4, msgId: `repair-${fromPeerId}`, senderId: fromPeerId, ts: Date.now(), traceId: `trace-repair-${fromPeerId}` },
        { msgId: message.id.msgId, fromPeerId, toPeerId, reason: 'retransmit', observedAtEpochMs: Date.now() }
    );
}

/** A members-topic room multicast as the origin's transport copy to `r`. */
function createMembersTransportCopy(): ALMessage {
    return toTransportCopy(newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.chat', resourceId: 'chat-1', contextId: ORIGIN_ROOM.groupId },
            groupRef: ORIGIN_ROOM,
            typeId: MEMBERS_TYPE_ID,
            resource: { text: 'hello' },
            options: { ack: 'none', reliability: 'best-effort', ttlMs: 30_000, traceId: 'trace-members' }
        }
    ));
}

function toTransportCopy(message: ALMessage): ALMessage {
    return {
        ...message,
        targets: { mode: 'multicast', groupRef: ORIGIN_ROOM, recipientPeerIds: ['a', 'r', 'c'], snapshotVersion: 3 },
        forwarding: { ...message.forwarding, nextHopPeerIds: ['r'] },
        constraints: { ...message.constraints, expiresAtMs: message.id.ts + 30_000 }
    };
}

/** The relay's next snapshot no longer lets `principalId` subscribe: it may still publish. */
function toSubscribeRevokedSnapshot(chain: OriginRelayChain, principalId: string): GroupSnapshot {
    return {
        ...chain.snapshot,
        group: { ...chain.snapshot.group, snapshotVersion: 4 },
        publicationGrants: chain.snapshot.publicationGrants.map((grant) =>
            grant.principalId === principalId ? { ...grant, topics: { [PUBLICATION_TOPIC_ID]: PUBLISH_ONLY } } : grant
        )
    };
}

function readAdmissionReasons(fixture: RtcRelayOverlayFixture, typeId = GRANTED_TYPE_ID): readonly string[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.typeId === typeId ? [event.reason] : []);
}
