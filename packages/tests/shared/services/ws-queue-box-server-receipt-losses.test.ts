import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALReceiptPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    AL_RECEIPT_DEADLINE_GRACE_MS,
    newALAckControlMessage,
    newALNackControlMessage,
    type ALAckPayload
} from '@shared/al-contracts/al-control.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-stores.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { toALReceiptRecordNamespace } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import type { ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { toWsQueueBoxServerOutsideAudienceAck } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-outside-audience-ack.ts';
import { WsQueueBoxServerReceiptAggregation } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';

import { createDelegatingALAdmissionWorkBackend } from '../alm/create-delegating-al-admission-work-backend.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

const SERVER = 'server';
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const ROOM_MESSAGE_LIFETIME_MS = 30_000;
const CLIENT_REF = { originPeerId: 'a', msgId: 'room-message-1' };
const PUBLICATION_REF = { originPeerId: SERVER, msgId: 'delta-1' };

interface LossFixture {
    readonly aggregation: WsQueueBoxServerReceiptAggregation;
    readonly losses: WsQueueBoxServerReceiptLosses;
    readonly engine: InboxOutboxEngine;
    readonly record: ALReceiptRecord;
    /** The receipt controls the aggregation enqueued for an origin. */
    readonly enqueued: ALMessage[];
    readonly clock: { nowMs: number; };
    /** How far the clock the record's rows expire on runs ahead of the work queue's, as a store on another clock may. */
    readonly storeLead: { ms: number; };
    /** The record's next `n` writes lose their commit, as a write whose fence another write took. */
    readonly losingWrites: { remaining: number; };
}

/** The server's pending row of its publication, as its dequeue wrote it: `c` answered outside the audience. */
function pendingPublicationRow(nowMs: number): ALOutboundPendingAckSnapshot {
    return {
        msgId: PUBLICATION_REF.msgId,
        mode: 'receiver',
        expectedPeerIds: ['b', 'c'],
        ackedPeerIds: [],
        outsideAudiencePeerIds: ['c'],
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: nowMs + 2_000
    };
}

/** The record's stores: its rows expire on the store's clock, its work rows fall due on the queue's. */
function createLosingRecordStores(
    clock: LossFixture['clock'],
    storeLead: LossFixture['storeLead'],
    losingWrites: LossFixture['losingWrites']
): ALReceiptRecordStores {
    const workQueue = new InMemoryQueueBox(new Map(), () => Temporal.Instant.fromEpochMilliseconds(clock.nowMs));
    const base = new InMemoryAdmissionBackend(
        createInMemoryALAdmissionState(workQueue),
        () => clock.nowMs + storeLead.ms
    );
    const backend: ALAdmissionWorkBackend = createDelegatingALAdmissionWorkBackend(base, {
        write: async (operation, executionExpiresAtMs) => {
            if (losingWrites.remaining > 0) {
                losingWrites.remaining -= 1;
                throw new ALAdmissionBackendConflictError('Another write took the fence');
            }
            return await base.write(operation, executionExpiresAtMs);
        }
    });
    return { backend, namespace: toALReceiptRecordNamespace('server-ws-qbox:test') };
}

function createLossFixture(): LossFixture {
    const clock = { nowMs: 1_000 };
    const storeLead = { ms: 0 };
    const losingWrites = { remaining: 0 };
    const recordStores = createLosingRecordStores(clock, storeLead, losingWrites);
    const engine = new InboxOutboxEngine({ nowEpochMs: () => clock.nowMs, random: () => 0, reportTaskFailure: () => undefined });
    const losses = new WsQueueBoxServerReceiptLosses();
    const enqueued: ALMessage[] = [];
    const aggregation = new WsQueueBoxServerReceiptAggregation({
        serverPeerId: SERVER,
        receiptObserver: undefined,
        receiptLosses: losses,
        clock: { nowMs: () => clock.nowMs },
        random: () => 0,
        newControlId: () => `receipt-${enqueued.length + 1}`,
        qosProvider: undefined,
        queueEngine: engine,
        recordStores,
        readIngressAudience: async () => undefined,
        enqueueOutbox: async (message) => {
            enqueued.push(message);
            return { verdict: { kind: 'admitted', durable: true, queuedAttempts: 0 }, message, entries: [], trackedReceiptAlgo: 'receiver' };
        },
        liveDelivery: {
            sendToResolvedPeer: () => 0,
            sendToResolvedPeerWithEvidence: () => ({ sentCount: 0, writes: [] })
        },
        acceptServerControl: async () => ({ kind: 'not-handled' }),
        acceptServerReceipt: async () => ({ kind: 'not-handled' }),
        readOwnPendingReceipt: async (msgId) =>
            msgId === PUBLICATION_REF.msgId
                ? { message: serverPublication(1_000), pending: pendingPublicationRow(1_000) }
                : undefined,
        readOwnPendingAck: async (msgId) => msgId === PUBLICATION_REF.msgId ? pendingPublicationRow(1_000) : undefined
    });
    onTestFinished(() => aggregation.dispose());
    const record = new ALReceiptRecord({ ...recordStores, nowMs: () => clock.nowMs });
    return { aggregation, losses, engine, record, enqueued, clock, storeLead, losingWrites };
}

describe('WS server receipt losses: a dropped count is counted, with no receipt observer', () => {
    it('counts a session\'s ACK whose count the record drops', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));

        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 1, expiredOpenReceipts: 0 });
        expect((await fixture.record.read(CLIENT_REF)).right?.tally.confirmedRecipientPeerIds).toEqual([]);
    });

    it('counts a recipient\'s outside-audience NACK of a server publication whose count the record drops', async () => {
        const fixture = createLossFixture();
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.acceptControlMessage(outsideAudienceNack('c'));

        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 1, expiredOpenReceipts: 0 });
    });

    it('counts the server\'s own not-sent record whose count the record drops', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.acceptControlMessage(toWsQueueBoxServerOutsideAudienceAck({
            message: clientRoomMessage(1_000),
            recipientPeerId: 'c',
            serverPeerId: SERVER,
            controlId: 'not-sent-c',
            nowMs: fixture.clock.nowMs
        }));

        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 1, expiredOpenReceipts: 0 });
        expect((await fixture.record.read(CLIENT_REF)).right?.tally.outsideAudienceRecipientPeerIds).toEqual([]);
    });

    it('counts a repair window\'s outside confirmation whose count the record drops', async () => {
        const fixture = createLossFixture();
        const opened = await fixture.aggregation.writeOwnReceiptOpening({
            message: serverPublication(1_000),
            pending: pendingPublicationRow(1_000)
        });
        expect(opened?.head.phase).toBe('open');
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.writeRepairView(serverPublication(1_000));

        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 1, expiredOpenReceipts: 0 });
    });

    it('counts nothing for a count the record writes, or one it answers as a repeat', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);

        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));
        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));

        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 0, expiredOpenReceipts: 0 });
        expect((await fixture.record.read(CLIENT_REF)).right?.tally.confirmedRecipientPeerIds).toEqual(['b']);
    });
});

describe('WS server receipt losses: a receipt whose head expired open is counted', () => {
    it.each([
        { name: 'its end', losingWrites: 0 },
        { name: 'the re-read after its end lost a fence', losingWrites: 1 }
    ])('counts a deadline pass that finds no head at $name, and sends no terminal receipt', async ({ losingWrites }) => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        const deadlineAtMs = (await fixture.record.read(CLIENT_REF)).right?.head.opening.deadlineAtMs ?? 0;
        // The queue still holds the deadline row it wrote with the head; the store's clock is past the head's grace.
        fixture.clock.nowMs = deadlineAtMs + AL_RECEIPT_DEADLINE_GRACE_MS / 2;
        fixture.storeLead.ms = AL_RECEIPT_DEADLINE_GRACE_MS / 2 + 1;
        fixture.losingWrites.remaining = losingWrites;

        await runWorker(fixture);

        expect(fixture.losingWrites.remaining).toBe(0);
        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 0, expiredOpenReceipts: 1 });
        expect(fixture.enqueued.map(toReceiptPhase)).toEqual(['admitted']);
    });

    it('counts nothing for a receipt its deadline pass ends', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        fixture.clock.nowMs += ROOM_MESSAGE_LIFETIME_MS;

        await runWorker(fixture);

        expect(fixture.losses.getCounts()).toEqual({ droppedCounts: 0, expiredOpenReceipts: 0 });
        expect(fixture.enqueued.map(toReceiptPhase)).toEqual(['admitted', 'timed-out']);
    });
});

async function openClientReceipt(fixture: LossFixture): Promise<void> {
    await fixture.aggregation.writeAdmittedReceipt({
        message: clientRoomMessage(1_000),
        originPeerId: 'a',
        roomAudience: { recipientPeerIds: ['a', 'b', 'c'], snapshotVersion: 7 },
        acceptance: { kind: 'admitted' },
        neverSentRecipientPeerIds: []
    });
    expect((await fixture.record.read(CLIENT_REF)).right?.head.phase).toBe('open');
}

/** Drives the record's worker as its own tests do: `executeOnce` starts a batch it does not wait for. */
async function runWorker(fixture: LossFixture): Promise<void> {
    for (let round = 0; round < 4; round += 1) {
        await fixture.engine.executeOnce();
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

function clientRoomMessage(nowMs: number): ALMessage {
    return {
        id: { v: 4, msgId: CLIENT_REF.msgId, ts: nowMs, senderId: 'a', traceId: 'trace-receipt-losses' },
        route: { topicId: 'room.notification', resourceId: 'resource', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: nowMs + ROOM_MESSAGE_LIFETIME_MS },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
    };
}

function serverPublication(nowMs: number): ALMessage {
    return {
        id: { v: 4, msgId: PUBLICATION_REF.msgId, ts: nowMs, senderId: SERVER, traceId: 'trace-receipt-losses-delta' },
        route: { topicId: 'group-state.delta', resourceId: 'resource', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: undefined,
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'delta.v1', contentType: 'application/json', resource: '{}' }
    };
}

function clientAck(recipient: string): ALAckPayload {
    return toTestALAckPayload({
        ackedMsgId: CLIENT_REF.msgId,
        fromPeerId: recipient,
        toPeerId: 'a',
        originPeerId: 'a',
        logicalRecipientPeerId: recipient,
        carrier: 'ws',
        status: 'delivered',
        observedAtEpochMs: 1_000
    });
}

function sessionAckControl(ack: ALAckPayload): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${ack.fromPeerId}`, senderId: ack.fromPeerId, ts: 1_000, traceId: 'trace-receipt-losses' },
        ack
    );
}

function outsideAudienceNack(recipient: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${recipient}`, senderId: recipient, ts: 1_000, traceId: 'trace-receipt-losses-delta' },
        {
            msgId: PUBLICATION_REF.msgId,
            fromPeerId: recipient,
            toPeerId: SERVER,
            logicalRecipientPeerId: recipient,
            originPeerId: SERVER,
            reason: 'not-subscribed',
            observedAtEpochMs: 1_000,
            proof: null
        }
    );
}

function toReceiptPhase(message: ALMessage): string {
    return decodeALReceiptPayload(JSON.parse(message.payload.resource)).phase;
}
