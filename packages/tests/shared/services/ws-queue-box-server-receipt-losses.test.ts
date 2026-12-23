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
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { toALReceiptRecordNamespace } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import type { ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { toALReceiptRecordWorkKey } from '@shared/alm/receipt-record/al-receipt-record-work-entry.ts';
import { AL_RECEIPT_RECORD_WORK_LEASE_MS } from '@shared/alm/receipt-record/al-receipt-record-worker.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { AL_WORK_READINESS_MEMORY_MS } from '@shared/alm/work/al-work-loop.ts';
import type { AdminOperationsAlmReceiptLosses } from '@shared/api/admin-operations-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { toWsQueueBoxServerEndedReceiptControlId } from '@shared/services/ws-queue-box-server/receipt/to-ws-queue-box-server-receipt-control.ts';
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
const NO_LOSSES: AdminOperationsAlmReceiptLosses = {
    droppedCounts: 0,
    expiredOpenReceipts: 0,
    unstoredTerminalReceipts: 0,
    absentEndedHeads: 0,
    abandonedEndedReceipts: 0,
    failedEnds: 0,
    failedOpens: 0,
    failedCounts: 0
};
const STORAGE_UNAVAILABLE: ALDeliveryAdmissionVerdict = {
    kind: 'storage-unavailable',
    cause: 'transaction-failed',
    detail: 'The outbox store lost its connection'
};

interface LossFixture {
    readonly aggregation: WsQueueBoxServerReceiptAggregation;
    readonly losses: WsQueueBoxServerReceiptLosses;
    readonly engine: InboxOutboxEngine;
    readonly record: ALReceiptRecord;
    /** The receipt controls the aggregation enqueued for an origin. */
    readonly enqueued: ALMessage[];
    /** The outbox's rows, one per control id, as its insert-if-absent keeps them. */
    readonly outboxRows: Map<string, ALMessage>;
    /** The outbox's next answers, each given instead of storing the control it is asked to store. */
    readonly outboxAnswers: ALDeliveryAdmissionVerdict[];
    /** The control ids of the terminal receipts the server's own pending row took. */
    readonly settledServerReceipts: string[];
    /** The queue the record's work rows live in. */
    readonly workQueue: InMemoryQueueBox;
    readonly recordNamespace: string;
    readonly clock: { nowMs: number; };
    /** How far the clock the record's rows expire on runs ahead of the work queue's, as a store on another clock may. */
    readonly storeLead: { ms: number; };
    /** The record's next `n` writes lose their commit, as a write whose fence another write took. */
    readonly losingWrites: { remaining: number; };
    /** The record's write after `afterWrites` more rejects once with `error`: a failure, or a conflict as a fence lost. */
    readonly rejectedWrite: { afterWrites: number; error: Error | undefined; };
}

/** The server's pending row of its publication, as its dequeue wrote it: `c` answered outside the audience. */
function pendingPublicationRow(nowMs: number): ALOutboundPendingAckSnapshot {
    return {
        msgId: PUBLICATION_REF.msgId,
        mode: 'receiver',
        expectedPeerIds: ['b', 'c'],
        ackedPeerIds: [],
        outsideAudiencePeerIds: ['c'],
        refusedPeers: [],
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: nowMs + 2_000,
        firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
    };
}

/** The record's stores: its rows expire on the store's clock, its work rows fall due on the queue's. */
function createLosingRecordStores(
    fixture: Pick<LossFixture, 'workQueue' | 'clock' | 'storeLead' | 'losingWrites' | 'rejectedWrite'>
): ALReceiptRecordStores {
    const { workQueue, clock, storeLead, losingWrites, rejectedWrite } = fixture;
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
            const { error } = rejectedWrite;
            if (error !== undefined && rejectedWrite.afterWrites === 0) {
                rejectedWrite.error = undefined;
                throw error;
            }
            rejectedWrite.afterWrites -= 1;
            return await base.write(operation, executionExpiresAtMs);
        }
    });
    return { backend, namespace: toALReceiptRecordNamespace('server-ws-qbox:test') };
}

function createLossFixture(): LossFixture {
    const clock = { nowMs: 1_000 };
    const storeLead = { ms: 0 };
    const losingWrites = { remaining: 0 };
    const rejectedWrite: LossFixture['rejectedWrite'] = { afterWrites: 0, error: undefined };
    const workQueue = new InMemoryQueueBox(new Map(), () => Temporal.Instant.fromEpochMilliseconds(clock.nowMs));
    const recordStores = createLosingRecordStores({ workQueue, clock, storeLead, losingWrites, rejectedWrite });
    const engine = new InboxOutboxEngine({ nowEpochMs: () => clock.nowMs, random: () => 0, reportTaskFailure: () => undefined });
    const losses = new WsQueueBoxServerReceiptLosses();
    const enqueued: ALMessage[] = [];
    const outboxRows = new Map<string, ALMessage>();
    const outboxAnswers: ALDeliveryAdmissionVerdict[] = [];
    const settledServerReceipts: string[] = [];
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
        readIngressAdmission: async (msgId) => msgId === CLIENT_REF.msgId ? { recipientPeerIds: ['b', 'c'], authenticatedScope: ROOM } : undefined,
        enqueueOutbox: async (message) => {
            enqueued.push(message);
            const verdict = outboxAnswers.shift() ?? writeOutboxRow(outboxRows, message);
            return { verdict, message, entries: [], trackedReceiptAlgo: 'receiver' };
        },
        liveDelivery: {
            sendToResolvedPeer: () => 0,
            sendToResolvedPeerWithEvidence: () => ({ sentCount: 0, writes: [] })
        },
        acceptServerControl: async () => ({ kind: 'not-handled' }),
        acceptServerReceipt: async (control) => {
            settledServerReceipts.push(control.id.msgId);
            return { kind: 'committed' };
        },
        readOwnPendingReceipt: async (msgId) =>
            msgId === PUBLICATION_REF.msgId
                ? { message: serverPublication(1_000), pending: pendingPublicationRow(1_000) }
                : undefined,
        readOwnPendingAck: async (msgId) => msgId === PUBLICATION_REF.msgId ? pendingPublicationRow(1_000) : undefined
    });
    onTestFinished(() => aggregation.dispose());
    const record = new ALReceiptRecord({ ...recordStores, nowMs: () => clock.nowMs });
    return {
        aggregation,
        losses,
        engine,
        record,
        enqueued,
        outboxRows,
        outboxAnswers,
        settledServerReceipts,
        workQueue,
        recordNamespace: recordStores.namespace,
        clock,
        storeLead,
        losingWrites,
        rejectedWrite
    };
}

/** The outbox's insert-if-absent under the control id: one row per id, and a repeat is its duplicate. */
function writeOutboxRow(rows: Map<string, ALMessage>, message: ALMessage): ALDeliveryAdmissionVerdict {
    if (rows.has(message.id.msgId)) {
        return { kind: 'duplicate' };
    }
    rows.set(message.id.msgId, message);
    return { kind: 'admitted', durable: true, queuedAttempts: 0 };
}

describe('WS server receipt losses: a dropped count is counted, with no receipt observer', () => {
    it('counts a session\'s ACK whose count the record drops', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));

        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, droppedCounts: 1 });
        expect((await fixture.record.read(CLIENT_REF)).right?.tally.confirmedRecipientPeerIds).toEqual([]);
    });

    it('counts a recipient\'s outside-audience NACK of a server publication whose count the record drops', async () => {
        const fixture = createLossFixture();
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.acceptControlMessage(outsideAudienceNack('c'));

        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, droppedCounts: 1 });
    });

    it('counts the server\'s own not-sent record whose count the record drops', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.acceptControlMessage(notSentRecord('c'));

        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, droppedCounts: 1 });
        expect((await fixture.record.read(CLIENT_REF)).right?.tally.outsideAudienceRecipientPeerIds).toEqual([]);
    });

    it('counts a repair window\'s outside confirmation whose count the record drops', async () => {
        const fixture = createLossFixture();
        await openOwnReceipt(fixture);
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.writeRepairView(serverPublication(1_000));

        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, droppedCounts: 1 });
    });

    it('counts nothing for a count the record writes, or one it answers as a repeat', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);

        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));
        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));

        expect(fixture.losses.getCounts()).toEqual(NO_LOSSES);
        expect((await fixture.record.read(CLIENT_REF)).right?.tally.confirmedRecipientPeerIds).toEqual(['b']);
    });
});

describe('WS server receipt losses: an end that fails is counted, and still fails its caller', () => {
    it('counts the end of an ACK that completes the set when the end\'s write fails', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));
        Object.assign(fixture.rejectedWrite, { afterWrites: 1, error: new Error('The store lost its connection') });

        const accepted = fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('c')));

        await expect(accepted).rejects.toThrow('The store lost its connection');
        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, failedEnds: 1 });
        const view = (await fixture.record.read(CLIENT_REF)).right;
        expect(view?.head.phase).toBe('open');
        expect(view?.tally.complete).toBe(true);
    });

    it('counts nothing for an end that loses to another end', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('b')));
        Object.assign(fixture.rejectedWrite, {
            afterWrites: 1,
            error: new ALAdmissionBackendConflictError('Another end took the fence')
        });

        await fixture.aggregation.acceptControlMessage(sessionAckControl(clientAck('c')));

        expect(fixture.rejectedWrite.error).toBeUndefined();
        expect(fixture.losses.getCounts()).toEqual(NO_LOSSES);
    });
});

describe('WS server receipt losses: an open that fails is counted, and still fails its caller', () => {
    it.each(
        [
            { name: 'an admitted message', acceptance: { kind: 'admitted' } },
            { name: 'a copy sent again that finds no head', acceptance: { kind: 'duplicate', cause: 'dedup-row' } }
        ] as const
    )('counts the open of $name when the open\'s write fails', async ({ acceptance }) => {
        const fixture = createLossFixture();
        Object.assign(fixture.rejectedWrite, { afterWrites: 0, error: new Error('The store lost its connection') });

        const opened = fixture.aggregation.writeAdmittedReceipt(clientAdmission(acceptance));

        await expect(opened).rejects.toThrow('The store lost its connection');
        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, failedOpens: 1 });
        expect((await fixture.record.read(CLIENT_REF)).left).toEqual({ kind: 'head-absent' });
        expect(fixture.enqueued).toEqual([]);
    });

    it('counts nothing for an open that loses to another open', async () => {
        const fixture = createLossFixture();
        fixture.losingWrites.remaining = 1;

        await fixture.aggregation.writeAdmittedReceipt(clientAdmission({ kind: 'admitted' }));

        expect(fixture.losingWrites.remaining).toBe(0);
        expect(fixture.losses.getCounts()).toEqual(NO_LOSSES);
    });
});

/** One count whose write rejects: what opens its head, if anything, and how the count is asked for. */
interface FailedCountCase {
    readonly name: string;
    readonly prepare: (fixture: LossFixture) => Promise<void>;
    /** The record's writes that run before the one that fails. */
    readonly afterWrites: number;
    readonly count: (
        fixture: LossFixture
    ) => ReturnType<WsQueueBoxServerReceiptAggregation['acceptControlMessage' | 'writeRepairView']>;
}

const FAILED_COUNT_CASES: readonly FailedCountCase[] = [
    {
        name: 'a session\'s ACK',
        prepare: openClientReceipt,
        afterWrites: 0,
        count: async ({ aggregation }) => await aggregation.acceptControlMessage(sessionAckControl(clientAck('b')))
    },
    {
        name: 'the server\'s own not-sent record',
        prepare: openClientReceipt,
        afterWrites: 0,
        count: async ({ aggregation }) => await aggregation.acceptControlMessage(notSentRecord('c'))
    },
    {
        name: 'the server\'s own not-sent record that arrives before the head',
        prepare: async () => {},
        afterWrites: 1,
        count: async ({ aggregation }) => await aggregation.acceptControlMessage(notSentRecord('c'))
    },
    {
        name: 'an outside-audience NACK that finds its head',
        prepare: openOwnReceipt,
        afterWrites: 0,
        count: async ({ aggregation }) => await aggregation.acceptControlMessage(outsideAudienceNack('c'))
    },
    {
        name: 'an outside-audience NACK that arrives before the head',
        prepare: async () => {},
        afterWrites: 1,
        count: async ({ aggregation }) => await aggregation.acceptControlMessage(outsideAudienceNack('c'))
    },
    {
        name: 'a repair window\'s outside confirmation',
        prepare: openOwnReceipt,
        afterWrites: 0,
        count: async ({ aggregation }) => await aggregation.writeRepairView(serverPublication(1_000))
    }
];

describe('WS server receipt losses: a count that fails is counted, and still fails its caller', () => {
    it.each(FAILED_COUNT_CASES)('counts $name when the count\'s write fails', async ({ prepare, afterWrites, count }) => {
        const fixture = createLossFixture();
        await prepare(fixture);
        Object.assign(fixture.rejectedWrite, { afterWrites, error: new Error('The store lost its connection') });

        await expect(count(fixture)).rejects.toThrow('The store lost its connection');

        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, failedCounts: 1 });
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
        expect(fixture.losses.getCounts()).toEqual({ ...NO_LOSSES, expiredOpenReceipts: 1 });
        expect(fixture.enqueued.map(toReceiptPhase)).toEqual(['admitted']);
    });

    it('counts nothing for a receipt its deadline pass ends', async () => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        fixture.clock.nowMs += ROOM_MESSAGE_LIFETIME_MS;

        await runWorker(fixture);

        expect(fixture.losses.getCounts()).toEqual(NO_LOSSES);
        expect(fixture.enqueued.map(toReceiptPhase)).toEqual(['admitted', 'timed-out']);
    });
});

/** How one ended head's work runs, from a receipt its deadline pass ends, and the loss it counts, if any. */
interface EndedHeadCase {
    readonly name: string;
    readonly drive: (fixture: LossFixture) => Promise<void>;
    /** Undefined when the outbox stores the terminal receipt. */
    readonly loss: 'unstoredTerminalReceipts' | 'absentEndedHeads' | 'abandonedEndedReceipts' | undefined;
    /** Whether the server's own pending row takes the terminal receipt. */
    readonly settlesServerRow: boolean;
}

const ENDED_HEAD_CASES: readonly EndedHeadCase[] = [
    { name: 'its first delivery is stored', drive: runWorker, loss: undefined, settlesServerRow: true },
    {
        name: 'its row is claimed again after the outbox stored it',
        drive: async (fixture) => {
            await runWorker(fixture);
            await rewriteEndedWork(fixture, { status: EntityStatus.NEW, attempts: 0 });
            await runWorkerLater(fixture, AL_WORK_READINESS_MEMORY_MS + 1);
        },
        loss: undefined,
        settlesServerRow: true
    },
    {
        name: 'the outbox retains its admission first, and stores it on the retry',
        drive: async (fixture) => {
            fixture.outboxAnswers.push({ kind: 'pending' });
            await runWorker(fixture);
            expect(fixture.settledServerReceipts).toEqual([]);
            await runWorkerLater(fixture, AL_WORK_READINESS_MEMORY_MS + 1);
        },
        loss: undefined,
        settlesServerRow: true
    },
    {
        name: 'the outbox answers it expired',
        drive: async (fixture) => {
            fixture.outboxAnswers.push({ kind: 'expired', detail: 'Message expired or is too stale' });
            await runWorker(fixture);
        },
        loss: 'unstoredTerminalReceipts',
        settlesServerRow: true
    },
    {
        name: 'its head expires before the claim that retries a failed delivery',
        drive: async (fixture) => {
            fixture.outboxAnswers.push(STORAGE_UNAVAILABLE);
            await runWorker(fixture);
            // The store's clock passes the ended head's grace; the queue's still holds the ended row.
            fixture.storeLead.ms = AL_RECEIPT_DEADLINE_GRACE_MS;
            await runWorkerLater(fixture, AL_WORK_READINESS_MEMORY_MS + 1);
        },
        loss: 'absentEndedHeads',
        settlesServerRow: false
    },
    {
        name: 'its delivery fails on its last attempt',
        drive: async (fixture) => {
            fixture.outboxAnswers.push(STORAGE_UNAVAILABLE, STORAGE_UNAVAILABLE);
            await runWorker(fixture);
            await rewriteEndedWork(fixture, { status: EntityStatus.RETRY, attempts: 19 });
            await runWorkerLater(fixture, AL_WORK_READINESS_MEMORY_MS + 1);
        },
        loss: 'abandonedEndedReceipts',
        settlesServerRow: false
    },
    {
        name: 'its lease runs out on its last attempt',
        drive: async (fixture) => {
            fixture.outboxAnswers.push(STORAGE_UNAVAILABLE);
            await runWorker(fixture);
            await rewriteEndedWork(fixture, { status: EntityStatus.RESERVED, attempts: 20 });
            await runWorkerLater(fixture, AL_RECEIPT_RECORD_WORK_LEASE_MS + 1);
        },
        loss: 'abandonedEndedReceipts',
        settlesServerRow: false
    }
];

describe('WS server receipt losses: an ended head yields one terminal receipt row or one counted loss', () => {
    it.each(ENDED_HEAD_CASES)('when $name', async ({ drive, loss, settlesServerRow }) => {
        const fixture = createLossFixture();
        await openClientReceipt(fixture);
        const deadlineAtMs = (await fixture.record.read(CLIENT_REF)).right?.head.opening.deadlineAtMs ?? 0;
        fixture.clock.nowMs = deadlineAtMs + 1;

        await drive(fixture);

        const controlId = toWsQueueBoxServerEndedReceiptControlId(CLIENT_REF);
        const terminalRowIds = [...fixture.outboxRows.values()]
            .filter((row) => toReceiptPhase(row) !== 'admitted')
            .map((row) => row.id.msgId);
        const countedLosses = Object.values(fixture.losses.getCounts()).reduce((sum, count) => sum + count, 0);
        expect(terminalRowIds.length + countedLosses).toBe(1);
        expect(terminalRowIds).toEqual(loss === undefined ? [controlId] : []);
        expect(fixture.losses.getCounts()).toEqual(loss === undefined ? NO_LOSSES : { ...NO_LOSSES, [loss]: 1 });
        expect(fixture.settledServerReceipts.includes(controlId)).toBe(settlesServerRow);
    });
});

async function openClientReceipt(fixture: LossFixture): Promise<void> {
    await fixture.aggregation.writeAdmittedReceipt(clientAdmission({ kind: 'admitted' }));
    expect((await fixture.record.read(CLIENT_REF)).right?.head.phase).toBe('open');
}

function clientAdmission(
    acceptance: WsQueueBoxServerReceiptAggregation.AdmittedMessage['acceptance']
): WsQueueBoxServerReceiptAggregation.AdmittedMessage {
    return {
        message: clientRoomMessage(1_000),
        originPeerId: 'a',
        roomAudience: { recipientPeerIds: ['a', 'b', 'c'], snapshotVersion: 7 },
        acceptance,
        neverSentRecipientPeerIds: []
    };
}

async function openOwnReceipt(fixture: LossFixture): Promise<void> {
    const opened = await fixture.aggregation.writeOwnReceiptOpening({
        message: serverPublication(1_000),
        pending: pendingPublicationRow(1_000)
    });
    expect(opened?.head.phase).toBe('open');
}

/** The control the server makes of a recipient it did not send the client's message to. */
function notSentRecord(recipientPeerId: string): ALMessage {
    return toWsQueueBoxServerOutsideAudienceAck({
        message: clientRoomMessage(1_000),
        recipientPeerId,
        serverPeerId: SERVER,
        controlId: `not-sent-${recipientPeerId}`,
        nowMs: 1_000
    });
}

/** Drives the record's worker as its own tests do: `runOnce` starts a batch it does not wait for. */
async function runWorker(fixture: LossFixture): Promise<void> {
    for (let round = 0; round < 4; round += 1) {
        await fixture.engine.runOnce();
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

/** Runs the worker once the clock has moved on, past a remembered readiness answer, a retry's wait or a lease. */
async function runWorkerLater(fixture: LossFixture, afterMs: number): Promise<void> {
    fixture.clock.nowMs += afterMs;
    await runWorker(fixture);
}

/**
 * Puts the client receipt's ended row back as a queue whose claim was lost or retried would hold it: due now, with
 * `attempts` spent; a reserved row's lease started now.
 */
async function rewriteEndedWork(
    fixture: LossFixture,
    rewrite: { readonly status: EntityStatus; readonly attempts: number; }
): Promise<void> {
    const key = toALReceiptRecordWorkKey(fixture.recordNamespace, 'ended', CLIENT_REF);
    const entry = await fixture.workQueue.getItem(key);
    if (entry === undefined) {
        throw new Error('The ended row is gone from the queue');
    }
    const now = Temporal.Instant.fromEpochMilliseconds(fixture.clock.nowMs);
    const rewritten: ResourceEntry = {
        ...entry,
        status: rewrite.status,
        dequeueAudit: {
            startTs: rewrite.status === EntityStatus.RESERVED ? now : undefined,
            endTs: undefined,
            nextTs: rewrite.status === EntityStatus.RETRY ? now : undefined,
            attempts: rewrite.attempts
        }
    };
    await fixture.workQueue.setItem(key, rewritten, { expireAtTimestamp: entry.audit.expiryTs.epochMilliseconds });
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
