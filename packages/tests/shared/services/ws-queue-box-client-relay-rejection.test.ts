import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { isRoomScopedALMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID, AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload, decodeALReceiptPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    newALNackControlMessage,
    newALServerControlMessage,
    type ALNackReason,
    type ALReceiptPayload
} from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import {
    createInitialALDeliveryLifecycle,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { computeALDeliveryLifecycle } from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import type {
    WsServerInboundAuthorization,
    WsServerInboundAuthorizer
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
/** The ordering-resync scenario gap: far wider than any repair window, so the relay asks for a resync. */
const RESYNC_GAP_SEQ = 300;

interface RelayFixture {
    readonly server: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly sockets: Readonly<Record<'a' | 'b', SimulatedWebSocket>>;
}

interface SentControlSummary {
    readonly typeId: string;
    readonly msgId: string;
    readonly verdict: string;
}

interface OriginClient {
    readonly service: WsQueueBoxClientService;
    readonly outboundStores: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly settlements: ALDeliverySettlement[];
}

describe('a WS relay rejection at the origin (R-S2c-ii-5)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it.each(
        [
            { ack: 'none', state: 'transport-accepted' },
            { ack: 'receiver', state: 'rejected' }
        ] as const
    )('states the trusted server rejection of the gapped send with ack $ack, naming no server id; it reads $state', async ({ ack, state }) => {
        const fixture = await createRelayFixture();
        const origin = await createOriginClient();
        const first = orderedRoomMessage('ordered-1', 1, ack);
        const gapped = orderedRoomMessage('ordered-gapped', RESYNC_GAP_SEQ, ack);
        for (const message of [first, gapped]) {
            expect((await origin.service.enqueueOutboxIfAbsent(message)).verdict.kind).toBe('admitted');
            await fixture.server.acceptIncomingMessage(message, 'a');
        }
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readSentNacks(fixture.sockets.a).length;
        }).toBe(1);

        const nacks = readSentNacks(fixture.sockets.a);
        expect(nacks.map((nack) => nack.payload.typeId)).toEqual([AL_CONTROL_NACK_TYPE_ID]);
        await relayFrames(fixture.sockets.a, origin);

        const rejected = origin.settlements.filter((settlement) => settlement.kind === 'relay-rejected');
        expect(rejected).toEqual([{
            kind: 'relay-rejected',
            msgId: 'ordered-gapped',
            carrier: 'ws',
            lane: 'durable',
            atMs: expect.any(Number),
            relayRejection: { relay: 'trusted-server', reason: 'resync-required' },
            detail: 'The server relay refused the message: resync-required.',
            traceId: 'trace-ws-queue-box-client-relay-rejection'
        }]);
        expect(JSON.stringify(rejected)).not.toContain('server-1');
        // A send that tracks no receipt is already terminal at transport-accepted: the rejection lands as evidence only.
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'ordered-gapped')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('ordered-gapped', ack));
        expect(lifecycle.state).toBe(state);
        expect(lifecycle.evidence.relayRejection).toEqual({ relay: 'trusted-server', reason: 'resync-required' });
    });

    it('NACKs the gapped send resync-required when it arrives while the first send of its track is still admitting', async () => {
        const fixture = await createRelayFixture();
        const first = orderedRoomMessage('ordered-1', 1, 'receiver');
        const gapped = orderedRoomMessage('ordered-gapped', RESYNC_GAP_SEQ, 'receiver');

        // Two frames of one socket are admitted side by side: the second reads the track before the first commits it.
        await Promise.all([
            fixture.server.acceptIncomingMessage(first, 'a'),
            fixture.server.acceptIncomingMessage(gapped, 'a')
        ]);
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readSentNacks(fixture.sockets.a).length;
        }).toBe(1);

        expect(readSentNacks(fixture.sockets.a).map((nack) => JSON.parse(nack.payload.resource))).toEqual([
            expect.objectContaining({ msgId: 'ordered-gapped', reason: 'resync-required' })
        ]);
    });

    it('characterization (D640): a conflicted receipted drop reaches the origin as its NACK and no receipt; the handle ends rejected', async () => {
        const fixture = await createRelayFixture();
        const origin = await createOriginClient();
        const first = orderedRoomMessage('ordered-1', 1, 'receiver');
        const gapped = orderedRoomMessage('ordered-gapped', RESYNC_GAP_SEQ, 'receiver');
        for (const message of [first, gapped]) {
            expect((await origin.service.enqueueOutboxIfAbsent(message)).verdict.kind).toBe('admitted');
        }

        // The conflicted gapped send is kept `pending-admission`, which starts no receipt; its replay NACKs it. The
        // admitted send's receipt is written to the origin's socket at its admission, before that replay runs.
        await Promise.all([
            fixture.server.acceptIncomingMessage(first, 'a'),
            fixture.server.acceptIncomingMessage(gapped, 'a')
        ]);
        const expectedControls = [
            { typeId: AL_CONTROL_RECEIPT_TYPE_ID, msgId: 'ordered-1', verdict: 'admitted' },
            { typeId: AL_CONTROL_NACK_TYPE_ID, msgId: 'ordered-gapped', verdict: 'resync-required' }
        ];
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return toSentControlSummaries(fixture.sockets.a);
        }).toEqual(expectedControls);
        for (let pass = 0; pass < 4; pass += 1) {
            await new Promise((resolve) => setImmediate(resolve));
            await fixture.engine.runOnce();
        }
        expect(toSentControlSummaries(fixture.sockets.a)).toEqual(expectedControls);
        await relayFrames(fixture.sockets.a, origin);

        const settlements = origin.settlements.filter((settlement) => settlement.msgId === 'ordered-gapped');
        expect(settlements.map((settlement) => settlement.kind)).toEqual([
            'attempt-started',
            'attempt-settled',
            'relay-rejected'
        ]);
        const lifecycle = settlements.reduce(computeALDeliveryLifecycle, toInitialLifecycle('ordered-gapped', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.relayRejection).toEqual({ relay: 'trusted-server', reason: 'resync-required' });
        // No receipt follows the NACK, because the server writes none for the send it kept.
        expect(
            await origin.outboundStores.admissionStore.readReceiptState({ originPeerId: 'a', msgId: 'ordered-gapped' })
        ).toBeUndefined();
    });

    it('never relays a session NACK to the peer it names', async () => {
        const fixture = await createRelayFixture();
        const nack = newALNackControlMessage(
            { v: 4, msgId: 'nack-from-b', senderId: 'b', ts: Date.now(), traceId: 'trace-ws-queue-box-client-relay-rejection' },
            toTestALNackPayload({
                msgId: 'ordered-gapped',
                fromPeerId: 'b',
                logicalRecipientPeerId: 'b',
                toPeerId: 'a',
                reason: 'resync-required',
                observedAtEpochMs: Date.now()
            })
        );

        const admitted = await fixture.server.acceptIncomingMessage(nack, 'b');

        expect(admitted.left).toBeDefined();
        expect(readSentNacks(fixture.sockets.a)).toEqual([]);
    });

    it('states the server refusing a room unicast to a non-member before admission; the receipted handle reads rejected (C3)', async () => {
        const fixture = await createRelayFixture();
        const origin = await createOriginClient();
        const unicast = roomUnicast('unicast-to-outsider', 'outsider');
        expect((await origin.service.enqueueOutboxIfAbsent(unicast)).verdict.kind).toBe('admitted');

        const refused = await fixture.server.acceptIncomingMessage(unicast, 'a');

        expect(refused.left?.code).toBe('unauthorized');
        expect(readSentNacks(fixture.sockets.a)).toHaveLength(1);
        await relayFrames(fixture.sockets.a, origin);
        expect(origin.settlements.filter((settlement) => settlement.kind === 'relay-rejected')).toEqual(
            [{
                kind: 'relay-rejected',
                msgId: 'unicast-to-outsider',
                carrier: 'ws',
                lane: 'durable',
                atMs: expect.any(Number),
                relayRejection: { relay: 'trusted-server', reason: 'unauthorized' },
                detail: 'The server relay refused the message: unauthorized.',
                traceId: 'trace-ws-queue-box-client-relay-rejection'
            }]
        );
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'unicast-to-outsider')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('unicast-to-outsider', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.relayRejection).toEqual({
            relay: 'trusted-server',
            reason: 'unauthorized'
        });
    });

    it('states the room authorizer refusing a room broadcast before admission; the receipted handle reads rejected at once (C3)', async () => {
        const fixture = await createRelayFixture(async () => ({
            authorized: false,
            reason: 'unauthorized',
            rejectionCode: 'unauthorized',
            logMessage: 'Rejected room message for room-1: member-not-active.',
            sendNack: true
        }));
        const origin = await createOriginClient();
        const broadcast: ALMessage = {
            ...roomUnicast('broadcast-refused', 'b'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM }
        };
        expect((await origin.service.enqueueOutboxIfAbsent(broadcast)).verdict.kind).toBe('admitted');

        const refused = await fixture.server.acceptIncomingMessage(broadcast, 'a');

        expect(refused.left?.code).toBe('unauthorized');
        await relayFrames(fixture.sockets.a, origin);
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'broadcast-refused')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('broadcast-refused', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.relayRejection).toEqual({ relay: 'trusted-server', reason: 'unauthorized' });
    });

    it('states the room authorizer fencing a sender no longer in the roster; the receipted handle reads rejected', async () => {
        const fixture = await createRelayFixture(async () => ({
            authorized: false,
            reason: 'membership-fenced',
            rejectionCode: 'unauthorized',
            logMessage: 'Rejected room message for room-1: the sender is no longer an active member.',
            sendNack: true
        }));
        const origin = await createOriginClient();
        const broadcast: ALMessage = {
            ...roomUnicast('broadcast-fenced', 'b'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM, minSnapshotVersion: 3, rosterVersion: 2 }
        };
        expect((await origin.service.enqueueOutboxIfAbsent(broadcast)).verdict.kind).toBe('admitted');

        const refused = await fixture.server.acceptIncomingMessage(broadcast, 'a');

        expect(refused.left?.code).toBe('unauthorized');
        await relayFrames(fixture.sockets.a, origin);
        expect(origin.settlements.filter((settlement) => settlement.kind === 'relay-rejected')).toEqual([{
            kind: 'relay-rejected',
            msgId: 'broadcast-fenced',
            carrier: 'ws',
            lane: 'durable',
            atMs: expect.any(Number),
            relayRejection: { relay: 'trusted-server', reason: 'membership-fenced' },
            detail: 'The server relay refused the message: membership-fenced.',
            traceId: 'trace-ws-queue-box-client-relay-rejection'
        }]);
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'broadcast-fenced')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('broadcast-fenced', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'membership-fenced' }
        });
    });

    it('states the room authorizer refusing a group-leader send for no leader; the handle reads rejected on its one sent attempt', async () => {
        const fixture = await createRelayFixture(async () => ({
            authorized: false,
            reason: 'no-leader',
            rejectionCode: 'unauthorized',
            logMessage: 'Rejected room message for room-1: no active leader inside the audience the send names.',
            sendNack: true
        }));
        const origin = await createOriginClient();
        const broadcast: ALMessage = {
            ...roomUnicast('broadcast-leaderless', 'b'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
            delivery: { reliability: 'at-least-once', ack: 'group-leader' }
        };
        expect((await origin.service.enqueueOutboxIfAbsent(broadcast)).verdict.kind).toBe('admitted');

        await fixture.server.acceptIncomingMessage(broadcast, 'a');
        await relayFrames(fixture.sockets.a, origin);

        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'broadcast-leaderless')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('broadcast-leaderless', 'group-leader'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.attempts).toHaveLength(1);
        expect(lifecycle.evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'no-leader' }
        });
    });

    it('states the server dropping an exclusive send on a resource another session holds; the receipted handle reads rejected', async () => {
        const fixture = await createRelayFixture();
        const origin = await createOriginClient();
        const held = await fixture.server.acceptIncomingMessage(exclusiveRoomBroadcast('claim-held', 'b'), 'b');
        expect(held.right).toEqual({ kind: 'admitted' });
        const contested = exclusiveRoomBroadcast('claim-contested', 'a');
        expect((await origin.service.enqueueOutboxIfAbsent(contested)).verdict.kind).toBe('admitted');

        const dropped = await fixture.server.acceptIncomingMessage(contested, 'a');

        expect(dropped.right).toEqual({
            kind: 'not-admitted',
            reason: 'Exclusive resource is held by another session',
            dropReasonCode: 'held-by-other'
        });
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readSentNacks(fixture.sockets.a).length;
        }).toBe(1);
        await relayFrames(fixture.sockets.a, origin);
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'claim-contested')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('claim-contested', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.attempts).toHaveLength(1);
        expect(lifecycle.evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'held-by-other' }
        });
    });

    it('ends a claim on held-by-other though the client already holds an admitted receipt for it: the handle reads rejected, and a later timed-out states nothing', async () => {
        const fixture = await createRelayFixture();
        const origin = await createOriginClient();
        const contested = exclusiveRoomBroadcast('claim-retained', 'a');
        expect((await origin.service.enqueueOutboxIfAbsent(contested)).verdict.kind).toBe('admitted');
        expect((await fixture.server.acceptIncomingMessage(exclusiveRoomBroadcast('claim-held', 'b'), 'b')).right)
            .toEqual({ kind: 'admitted' });
        await fixture.server.acceptIncomingMessage(contested, 'a');
        await expect.poll(async () => {
            await fixture.engine.runOnce();
            return readSentNacks(fixture.sockets.a).length;
        }).toBe(1);

        // The receipts are fed by hand: the server writes none for a claim it kept.
        await origin.service.acceptIncomingMessage(serverReceipt('claim-retained', 'admitted'));
        expect(
            await origin.outboundStores.admissionStore.readReceiptState({ originPeerId: 'a', msgId: 'claim-retained' })
        ).toBeDefined();
        await relayFrames(fixture.sockets.a, origin);

        expect(
            await origin.outboundStores.admissionStore.readReceiptState({ originPeerId: 'a', msgId: 'claim-retained' })
        ).toBeUndefined();
        await origin.service.acceptIncomingMessage(serverReceipt('claim-retained', 'timed-out'));
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'claim-retained')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('claim-retained', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'held-by-other' }
        });
    });

    it('a no-publish-grant NACK after the admitted receipt settles relay-rejected', async () => {
        const origin = await createOriginClient();
        const publication = { ...exclusiveRoomBroadcast('granted-revoked', 'a'), delivery: { reliability: 'at-least-once', ack: 'receiver' } } as const;
        expect((await origin.service.enqueueOutboxIfAbsent(publication)).verdict.kind).toBe('admitted');

        await origin.service.acceptIncomingMessage(serverReceipt('granted-revoked', 'admitted'));
        // A revoke committed after socket admission: route refuses the held dispatch after its admitted receipt.
        await origin.service.acceptIncomingMessage(serverNack('granted-revoked', 'no-publish-grant'));

        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'granted-revoked')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('granted-revoked', 'receiver'));
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.relayRejection).toEqual({ relay: 'trusted-server', reason: 'no-publish-grant' });
        expect(
            await origin.outboundStores.admissionStore.readReceiptState({ originPeerId: 'a', msgId: 'granted-revoked' })
        ).toBeUndefined();
    });

    it('states the server refusing a live publication on an outbox topic unsupported; the receipt-less handle stays transport-accepted with the rejection as evidence (D482)', async () => {
        const fixture = await createRelayFixture(async () => ({
            authorized: false,
            reason: 'unsupported',
            rejectionCode: 'unsupported',
            logMessage: 'Rejected a volatile best-effort publication on an outbox WS topic: room.pose',
            sendNack: true
        }));
        const origin = await createOriginClient();
        const live = livePublication('live-on-outbox');
        expect((await origin.service.enqueueOutboxIfAbsent(live)).verdict.kind).toBe('admitted');

        const refused = await fixture.server.acceptIncomingMessage(live, 'a');

        expect(refused.left?.code).toBe('unsupported');
        expect(readSentNacks(fixture.sockets.a)).toHaveLength(1);
        await relayFrames(fixture.sockets.a, origin);
        expect(origin.settlements.filter((settlement) => settlement.kind === 'relay-rejected')).toEqual([{
            kind: 'relay-rejected',
            msgId: 'live-on-outbox',
            carrier: 'ws',
            lane: 'durable',
            atMs: expect.any(Number),
            relayRejection: { relay: 'trusted-server', reason: 'unsupported' },
            detail: 'The server relay refused the message: unsupported.',
            traceId: 'trace-ws-queue-box-client-relay-rejection'
        }]);
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'live-on-outbox')
            .reduce(computeALDeliveryLifecycle, toInitialLifecycle('live-on-outbox', 'none'));
        expect(lifecycle.state).toBe('transport-accepted');
        expect(lifecycle.evidence.relayRejection).toEqual({ relay: 'trusted-server', reason: 'unsupported' });
    });

    it('ends the hop receipt of a live publication the server refused unsupported: the row is gone and the handle reads rejected (D482)', async () => {
        const fixture = await createRelayFixture(async () => ({
            authorized: false,
            reason: 'unsupported',
            rejectionCode: 'unsupported',
            logMessage: 'Rejected a volatile best-effort publication on an outbox WS topic: room.pose',
            sendNack: true
        }));
        const origin = await createOriginClient();
        const base = livePublication('live-hop-on-outbox');
        const live: ALMessage = { ...base, qos: { ...base.qos, ack: { algo: 'hop' } } };
        expect((await origin.service.enqueueOutboxIfAbsent(live)).trackedReceiptAlgo).toBe('hop');

        await fixture.server.acceptIncomingMessage(live, 'a');
        await relayFrames(fixture.sockets.a, origin);

        expect(
            await origin.outboundStores.admissionStore.readReceiptState({ originPeerId: 'a', msgId: 'live-hop-on-outbox' })
        ).toBeUndefined();
        const lifecycle = origin.settlements
            .filter((settlement) => settlement.msgId === 'live-hop-on-outbox')
            .reduce(
                computeALDeliveryLifecycle,
                createInitialALDeliveryLifecycle({
                    msgId: 'live-hop-on-outbox',
                    typeId: 'pose.v1',
                    ackMode: 'none',
                    receiptAlgo: 'hop',
                    expiresAtMs: undefined,
                    submittedAtMs: 0
                })
            );
        expect(lifecycle.state).toBe('rejected');
        expect(lifecycle.evidence.failure).toEqual({
            kind: 'relay-rejected',
            rejection: { relay: 'trusted-server', reason: 'unsupported' }
        });
    });

    // R-S3c-i-28: the origin tracks the server as the hop of a `hop` room unicast (R-S3a-4), and a NACK from a peer the
    // receipt expects is admitted, so the server's refusal ends that receipt as it ends a server-addressed one (R-S3c-i-21).
    it('ends the server hop receipt of a hop room unicast to a non-member on the server refusal; the handle reads failed', async () => {
        const fixture = await createRelayFixture();
        const origin = await createOriginClient();
        const unicast: ALMessage = {
            ...roomUnicast('hop-to-outsider', 'outsider'),
            delivery: { reliability: 'at-least-once', ack: 'none' },
            qos: { ack: { algo: 'hop' } }
        };
        expect((await origin.service.enqueueOutboxIfAbsent(unicast)).trackedReceiptAlgo).toBe('hop');

        const refused = await fixture.server.acceptIncomingMessage(unicast, 'a');

        expect(refused.left?.code).toBe('unauthorized');
        expect(readSentNacks(fixture.sockets.a)).toHaveLength(1);
        await relayFrames(fixture.sockets.a, origin);
        const settlements = origin.settlements.filter((settlement) => settlement.msgId === 'hop-to-outsider');
        expect(settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([{
            kind: 'receipt-exhausted',
            msgId: 'hop-to-outsider',
            carrier: 'ws',
            lane: 'durable',
            atMs: expect.any(Number),
            mode: 'hop',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['server-1'],
            outsideAudiencePeerIds: [],
            cause: 'hop-refused',
            refusals: [{ peerId: 'server-1', reason: 'unauthorized' }],
            detail: 'Hop server-1 refused the message: unauthorized.',
            traceId: 'trace-ws-queue-box-client-relay-rejection'
        }]);
        expect(
            await origin.outboundStores.admissionStore.readReceiptState({
                originPeerId: 'a',
                msgId: 'hop-to-outsider'
            })
        ).toBeUndefined();
        const lifecycle = settlements.reduce(
            computeALDeliveryLifecycle,
            createInitialALDeliveryLifecycle({
                msgId: 'hop-to-outsider',
                typeId: 'command.v1',
                ackMode: 'none',
                receiptAlgo: 'hop',
                expiresAtMs: undefined,
                submittedAtMs: 0
            })
        );
        expect(lifecycle.state).toBe('failed');
        expect(lifecycle.evidence.relayRejection).toBeUndefined();
    });
});

async function createRelayFixture(
    authorize: WsServerInboundAuthorizer['authorize'] = authorizeEveryRoomMember
): Promise<RelayFixture> {
    const socketServer = new JsonWebSocketServer();
    const sockets = { a: new SimulatedWebSocket('ws://a'), b: new SimulatedWebSocket('ws://b') };
    for (const [peerId, socket] of Object.entries(sockets)) {
        await socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: peerId, socket }));
    }
    const recipients = () => [...socketServer.connections.keys()].map((peerId) => ({ peerId, connectionId: peerId }));
    const engine = new InboxOutboxEngine();
    const server = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket: socketServer,
        readAuthenticatedConnectionScope: (connection) =>
            socketServer.connections.get(connection.id) === connection
                ? { scope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId }, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        name: 'server-1',
        queueEngine: engine,
        forwardsRoomScopedMessages: false,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: (peerId) => recipients().filter((recipient) => recipient.peerId === peerId),
            resolveBroadcastRecipients: recipients
        }
    });
    server.authorizeInboundMessagesWith({ sendNacks: true, authorize });
    onTestFinished(() => server.dispose());
    return { server, engine, sockets };
}

async function authorizeEveryRoomMember(message: ALMessage): Promise<WsServerInboundAuthorization> {
    return isRoomScopedALMessage(message)
        ? { authorized: true, roomAudience: { recipientPeerIds: ['a', 'b'], snapshotVersion: 3 } }
        : { authorized: true };
}

/** The origin WS client: every frame it reads came from its server, the only source it has. */
async function createOriginClient(): Promise<OriginClient> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const client = new JsonWebSocketClient('ws://configured-server', createPassThroughTransportFaultPort());
    const connected = client.connect();
    await Promise.resolve();
    TestWebSocket.instances.at(-1)!.open();
    await connected;
    const settlements: ALDeliverySettlement[] = [];
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeALOutboundTransportMessage });
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(new Map()),
        socket: client,
        sessionId: 'a',
        serverPeerId: 'server-1',
        outboundStores,
        outboundSettlements: (settlement) => settlements.push(settlement)
    });
    onTestFinished(() => service.close());
    return { service, outboundStores, settlements };
}

async function relayFrames(socket: SimulatedWebSocket, origin: OriginClient): Promise<void> {
    for (const frame of socket.sent) {
        await origin.service.acceptIncomingMessage(JSON.parse(frame));
    }
}

/** The ordering-resync send: a retained room broadcast on one ordering key, with or without a receipt. */
function orderedRoomMessage(msgId: string, seq: number, ack: 'none' | 'receiver'): ALMessage {
    return {
        id: { v: 4, msgId, ts: Date.now(), senderId: 'a', traceId: 'trace-ws-queue-box-client-relay-rejection' },
        route: { topicId: 'room.ordered', resourceId: msgId, contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: Date.now() + 30_000 },
        ordering: { orderingKey: 'resync', epoch: 0, seq },
        delivery: { reliability: 'at-least-once', ack },
        payload: { typeId: 'ordered.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** A receipted command to one session of the room, which names its room so the room's authority admits it. */
function roomUnicast(msgId: string, toPeerId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: Date.now(), senderId: 'a', traceId: 'trace-ws-queue-box-client-relay-rejection' },
        route: { topicId: 'room.command', resourceId: msgId, contextId: ROOM.groupId },
        targets: { mode: 'unicast', toPeerId, groupRef: ROOM },
        constraints: { expiresAtMs: Date.now() + 30_000 },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'command.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** A live channel's send: a best-effort, receipt-less, volatile, latest-wins room broadcast. */
function livePublication(msgId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: Date.now(), senderId: 'a', traceId: 'trace-ws-queue-box-client-relay-rejection' },
        route: { topicId: 'room.pose', resourceId: 'entity-1', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: Date.now() + 30_000 },
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins' } },
        payload: { typeId: 'pose.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** A receipted exclusive room broadcast on the one resource every message this helper builds names. */
function exclusiveRoomBroadcast(msgId: string, senderId: string): ALMessage {
    return {
        id: { v: 4, msgId, ts: Date.now(), senderId, traceId: 'trace-ws-queue-box-client-relay-rejection' },
        route: { topicId: 'room.pickup', resourceId: 'pickup-1', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: Date.now() + 30_000 },
        delivery: { reliability: 'at-least-once', ack: 'receiver', ownership: 'exclusive' },
        payload: { typeId: 'pickup.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** The server's receipt of `phase` for an origin message of `a`, whose frozen audience is `b`. */
function serverReceipt(msgId: string, phase: ALReceiptPayload['phase']): ALMessage {
    const observedAtEpochMs = Date.now();
    return newALServerControlMessage({
        v: 4,
        msgId: `receipt-${phase}-${msgId}`,
        senderId: 'server-1',
        ts: observedAtEpochMs,
        traceId: 'trace-ws-queue-box-client-relay-rejection'
    }, {
        type: 'receipt',
        payload: {
            msgId,
            originPeerId: 'a',
            expectedRecipientPeerIds: ['b'],
            confirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 3,
            phase,
            observedAtEpochMs
        }
    });
}

/** The server's NACK of an origin message of `a`, as `route` sends it after admission. */
function serverNack(msgId: string, reason: ALNackReason): ALMessage {
    const observedAtEpochMs = Date.now();
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${msgId}`, senderId: 'server-1', ts: observedAtEpochMs, traceId: 'trace-ws-queue-box-client-relay-rejection' },
        toTestALNackPayload({ msgId, fromPeerId: 'server-1', logicalRecipientPeerId: 'server-1', toPeerId: 'a', reason, observedAtEpochMs })
    );
}

function toInitialLifecycle(msgId: string, ackMode: 'none' | 'receiver' | 'group-leader') {
    return createInitialALDeliveryLifecycle({
        msgId,
        typeId: 'ordered.v1',
        ackMode,
        receiptAlgo: ackMode === 'group-leader' ? 'leader' : ackMode,
        expiresAtMs: undefined,
        submittedAtMs: 0
    });
}

function readSentNacks(socket: SimulatedWebSocket): readonly ALMessage[] {
    return socket.sent
        .map((frame) => decodePersistedALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_NACK_TYPE_ID);
}

/** Each control frame the server sent the socket, in order: its type, the message it names, and its NACK reason or receipt phase. */
function toSentControlSummaries(socket: SimulatedWebSocket): readonly SentControlSummary[] {
    return socket.sent
        .map((frame) => decodePersistedALMessage(frame))
        .flatMap((message): readonly SentControlSummary[] => {
            if (message.payload.typeId === AL_CONTROL_NACK_TYPE_ID) {
                const nack = decodeALNackPayload(JSON.parse(message.payload.resource));
                return [{ typeId: AL_CONTROL_NACK_TYPE_ID, msgId: nack.msgId, verdict: nack.reason }];
            }
            if (message.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID) {
                const receipt = decodeALReceiptPayload(JSON.parse(message.payload.resource));
                return [{ typeId: AL_CONTROL_RECEIPT_TYPE_ID, msgId: receipt.msgId, verdict: receipt.phase }];
            }
            return [];
        });
}
