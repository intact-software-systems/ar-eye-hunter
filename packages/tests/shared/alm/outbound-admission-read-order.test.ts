import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { ALOutboundDispatchAdmission } from '@shared/alm/outbound/al-outbound-dispatch-admission.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createPSqlAdmissionTestStorage } from '../../shared-server/al-runtime/postgres/create-p-sql-admission-test-storage.ts';
import {
    createDefaultOutboundTestRuntime,
    createOutboundMessage,
    peekOutboundWorkReadyAt
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

describe('outbound admission observation order', () => {
    afterEach(() => vi.restoreAllMocks());

    it('keeps the raced normal admission authoritative while its stale same-message enqueue rereads it as a duplicate', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'read-race',
            decodePrepared: decodeOutboundTestPayload,
            namespace: 'read-race',
            backend,
            supersedenceTrackTtlMs: 300_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const admission = () =>
            new ALOutboundDispatchAdmission<OutboundTestPayload>({
                transactionTimings: undefined,
                lane: 'durable',
                admissionStore: store,
                toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
                decodePreparedMessage: decodeOutboundTestPayload,
                clock: { nowMs: Date.now },
                signAdmittedMessage: undefined,
                diagnostics: undefined,
                settlements: () => {}
            });
        const stale = admission();
        const winner = admission();
        const message = createOutboundMessage('same-message-read-race');
        const captured = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        const read = backend.read.bind(backend);
        let paused = false;
        vi.spyOn(backend, 'read').mockImplementation(async (key, decode) => {
            const value = await read(key, decode);
            if (key === `read-race:sent:${message.id.msgId}` && !paused) {
                paused = true;
                captured.resolve();
                await resume.promise;
            }
            return value;
        });
        const pending = stale.commit({
            msg: message,
            batchPredecessorSeqs: [],
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: {},
            repairHint: undefined,
            planner: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send' }]
            })
        });
        onTestFinished(async () => {
            resume.resolve();
            await pending;
        });
        await captured.promise;
        const won = await winner.commit({
            msg: message,
            batchPredecessorSeqs: [],
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: {},
            repairHint: undefined,
            planner: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
        });
        const winningSnapshot = await store.readSentMessage(message.id.msgId);
        resume.resolve();
        const rejected = await pending;
        expect(won.committed).toBe(true);
        expect(rejected.committed).toBe(false);
        // Its next attempt rereads at once and finds the winner's admission: it retains nothing.
        expect(rejected.computed.verdict).toEqual({ kind: 'duplicate' });
        expect(await store.readSentMessage(message.id.msgId)).toEqual(winningSnapshot);
        expect(winningSnapshot?.outboxKey).toBeDefined();
        const sent: string[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores: { admissionStore: store, workQueue: backend.workQueue },
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'changed' }]
            }),
            sendPreparedMessage: async () => {
                sent.push('sent');
                return { status: 'sent', submissionAttempted: true };
            }
        });
        await runtime.ready();
        expect(sent).toEqual([]);
        expect(await peekOutboundWorkReadyAt(backend.workQueue, store.namespace)).toBeUndefined();
        expect(await backend.workQueue.getItem(winningSnapshot!.outboxKey!)).toMatchObject({ status: 'NEW' });
        stale.dispose();
        winner.dispose();
    });
    it('rereads repair state after discovering its sender and capturing that sender version', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'repair-race',
            decodePrepared: decodeOutboundTestPayload,
            namespace: 'repair-race',
            backend,
            supersedenceTrackTtlMs: 300_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        // A message on a track: its admission gives the sender the version 1 the competing commit below fences on.
        const message: ALMessage = { ...createOutboundMessage('repair-read-race'), ordering: { orderingKey: 'conversation', epoch: 1, seq: 1 } };
        const admission = new ALOutboundDispatchAdmission<OutboundTestPayload>({
            transactionTimings: undefined,
            lane: 'durable',
            admissionStore: store,
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            decodePreparedMessage: decodeOutboundTestPayload,
            clock: { nowMs: Date.now },
            signAdmittedMessage: undefined,
            diagnostics: undefined,
            settlements: () => {}
        });
        await admission.commit({
            msg: message,
            batchPredecessorSeqs: [],
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: {},
            repairHint: undefined,
            planner: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
        });
        const captured = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        const read = backend.read.bind(backend);
        let paused = false;
        vi.spyOn(backend, 'read').mockImplementation(async (key, decode) => {
            const value = await read(key, decode);
            if (key === `repair-race:sent:${message.id.msgId}` && !paused) {
                paused = true;
                captured.resolve();
                await resume.promise;
            }
            return value;
        });
        const pending = store.readRepairMessage(
            message.id.msgId,
            (msg) => ({ msg, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [{ kind: 'send' }] })
        );
        onTestFinished(async () => {
            resume.resolve();
            await pending;
        });
        await captured.promise;
        expect(
            await store.commitBundle({
                senderId: message.id.senderId,
                expectedVersion: 1,
                fencesSender: true,
                message: { originPeerId: message.id.senderId, msgId: message.id.msgId, expectedVersion: 1, expiresAtMs: undefined },
                mutations: [{ kind: 'delete-sent-message', msgId: message.id.msgId }],
                durableEffects: [],
                endedTimeoutEffectIds: [],
                endedSends: []
            })
        ).toBe('committed');
        resume.resolve();
        const repair = await pending;
        expect(repair.clientRecord?.version).toBe(2);
        expect(repair.sentSnapshot).toBeUndefined();
        expect(repair.plan).toBeUndefined();
        admission.dispose();
    });
    it('rereads repair state from Postgres after capturing that sender version', async () => {
        const namespace = 'repair-race-psql';
        const storage = await createPSqlAdmissionTestStorage();
        const backend = new PSqlAdmissionWorkBackend({ sql: storage.sql, namespace, nowMs: Date.now });
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: namespace,
            decodePrepared: decodeOutboundTestPayload,
            namespace,
            backend,
            supersedenceTrackTtlMs: 300_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        // A message on a track: its admission gives the sender the version 1 the competing commit below fences on.
        const message: ALMessage = { ...createOutboundMessage('repair-read-race-psql'), ordering: { orderingKey: 'conversation', epoch: 1, seq: 1 } };
        const admission = new ALOutboundDispatchAdmission<OutboundTestPayload>({
            transactionTimings: undefined,
            lane: 'durable',
            admissionStore: store,
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            decodePreparedMessage: decodeOutboundTestPayload,
            clock: { nowMs: Date.now },
            signAdmittedMessage: undefined,
            diagnostics: undefined,
            settlements: () => {}
        });
        await admission.commit({
            msg: message,
            batchPredecessorSeqs: [],
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: {},
            repairHint: undefined,
            planner: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] })
        });
        const captured = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        // The SQL read itself is the pause point: a session that answered the second hop from a
        // cached observation never reaches it twice.
        const findEntry = PSqlRuntimeStateRepository.prototype.findEntry;
        let paused = false;
        vi.spyOn(PSqlRuntimeStateRepository.prototype, 'findEntry').mockImplementation(async function (
            this: PSqlRuntimeStateRepository,
            entryNamespace: string,
            key: string
        ) {
            const entry = await findEntry.call(this, entryNamespace, key);
            if (key === `${namespace}:sent:${message.id.msgId}` && !paused) {
                paused = true;
                captured.resolve();
                await resume.promise;
            }
            return entry;
        });
        const pending = store.readRepairMessage(
            message.id.msgId,
            (msg) => ({ msg, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [{ kind: 'send' }] })
        );
        onTestFinished(async () => {
            resume.resolve();
            await pending;
        });
        await captured.promise;
        expect(
            await store.commitBundle({
                senderId: message.id.senderId,
                expectedVersion: 1,
                fencesSender: true,
                message: { originPeerId: message.id.senderId, msgId: message.id.msgId, expectedVersion: 1, expiresAtMs: undefined },
                mutations: [{ kind: 'delete-sent-message', msgId: message.id.msgId }],
                durableEffects: [],
                endedTimeoutEffectIds: [],
                endedSends: []
            })
        ).toBe('committed');
        resume.resolve();
        const repair = await pending;
        expect(repair.clientRecord?.version).toBe(2);
        expect(repair.sentSnapshot).toBeUndefined();
        expect(repair.plan).toBeUndefined();
        admission.dispose();
    });
});
