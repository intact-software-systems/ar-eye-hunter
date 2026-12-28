import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALOutboundWorkPort } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import type { ALOutboundDispatchPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundRepairAdmission } from '@shared/alm/outbound/al-outbound-repair-admission.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { toALOutboundAckTimeoutEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { toALOutboundMessage } from '@shared/alm/outbound/to-al-outbound-message.ts';
import { validateALOutboundDispatch } from '@shared/alm/outbound/validate-al-outbound-dispatch.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { RetryableConflictError } from '@shared/resilience/try-with-policy.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    claimOutboundTestWork,
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundCanonicalEntry,
    createOutboundMessage,
    readOutboundTestAdmission,
    runOutboundWorkTask
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

describe('outbound message expiry', () => {
    afterEach(() => vi.useRealTimers());

    it('replaces superseded raw freshness before preparing the frame and work', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const original: ALMessage = {
            ...createOutboundMessage('downgrade'),
            constraints: undefined,
            qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 1_000 } } }
        };
        const before = JSON.stringify(original);
        const effective = normalizeALQosPolicy(original, { capabilities: { supportedExpiry: ['ttl-only'] } }).effective;
        const msg = toALOutboundMessage(original, effective);
        expect(msg.constraints?.expiresAtMs).toBe(31_000);
        expect(msg.qos?.expiry?.algo).toBe('ttl-only');
        vi.setSystemTime(2_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const read = await store.readOutgoingMessage({
            msg: original,
            planner: () => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ message: JSON.stringify(msg) }]
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: 2_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });
        expect(validateALOutboundDispatch(read, candidate).left).toBeUndefined();
        expect(await store.commitBundle(candidate.bundle!)).toBe('committed');
        const [work] = await claimOutboundTestWork(stores, 1);
        expect(work.expireAtTimestamp).toBe(31_000);
        expect(work.canonicalMessage).toEqual(JSON.parse(JSON.stringify(msg)));
        expect(work.payload).toMatchObject({ prepared: { message: JSON.stringify(msg) } });
        expect(JSON.stringify(original)).toBe(before);
    });

    it('captures topic freshness and preserves its deadline after policy changes', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const original = { ...createOutboundMessage('topic-freshness'), constraints: undefined };
        const selected = normalizeALQosPolicy(original, {
            defaults: {
                expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 500 } }
            }
        }).effective;
        const msg = toALOutboundMessage(original, selected);
        expect(msg.constraints?.expiresAtMs).toBe(1_500);
        const changed = normalizeALQosPolicy(msg, { capabilities: { supportedExpiry: ['ttl-only'] } }).effective;
        vi.setSystemTime(1_400);
        expect(toALOutboundMessage(msg, changed).constraints?.expiresAtMs).toBe(1_500);
        expect(original.constraints).toBeUndefined();
    });

    it.each([500, 60_000])('keeps an explicit finite %sms caller lifetime', (ttlMs) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const original = createOutboundMessage('caller-lifetime', { ttlMs });
        const msg = toALOutboundMessage(original, normalizeALQosPolicy(original).effective);
        expect(msg.constraints?.expiresAtMs).toBe(1_000 + ttlMs);
    });

    it.each([0, 1])('returns expiry at commit without partial state with %s prepared actions', async (preparedCount) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const msg = createOutboundMessage('commit-expiry', { ttlMs: 1_000 });
        const read = await store.readOutgoingMessage({
            msg: msg,
            planner: () => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: Array.from({ length: preparedCount }, () => ({ peer: 'captured' }))
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: 1_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });
        const before = JSON.stringify(candidate);
        vi.setSystemTime(2_000);
        expect(await store.commitBundle(candidate.bundle!)).toBe('expired');
        expect(await store.readSentMessage(msg.id.msgId)).toBeUndefined();
        expect(await claimOutboundTestWork(stores, 1)).toEqual([]);
        expect(JSON.stringify(candidate)).toBe(before);
    });

    it.each([0, 1])('rechecks expiry after waiting for the backend with %s prepared actions', async (preparedCount) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const state = createInMemoryALAdmissionState();
        const backend = new InMemoryAdmissionBackend(state, Date.now);
        const decoderObservations: boolean[] = [];
        let insideWriter = false;
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'held-writer',
            decodePrepared: (value) => {
                decoderObservations.push(insideWriter);
                return decodeOutboundTestPayload(value);
            },
            backend,
            namespace: 'held-writer',
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const msg = createOutboundMessage('held-expiry', { ttlMs: 1_000 });
        const read = await store.readOutgoingMessage({
            msg: msg,
            planner: () => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: Array.from({ length: preparedCount }, () => ({ peer: 'captured' }))
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: 1_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });
        const entered = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const write = backend.write.bind(backend);
        backend.write = async (operation) => {
            entered.resolve();
            await release.promise;
            insideWriter = true;
            try {
                return await write(operation);
            }
            finally {
                insideWriter = false;
            }
        };
        const committed = store.commitBundle(candidate.bundle!);
        await entered.promise;
        vi.setSystemTime(2_000);
        release.resolve();
        expect(await committed).toBe('expired');
        expect(decoderObservations).toEqual(preparedCount === 0 ? [] : [false]);
        expect(await store.readSentMessage(msg.id.msgId)).toBeUndefined();
        expect(await backend.workQueue.getAllKeys()).toEqual([]);
        expect(state.data.size).toBe(0);
    });

    it('retries a conflicting post-deadline acknowledgement cleanup before clearing its retained obligation', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('post-deadline-control', { ttlMs: 10 });
        const bundle = await readOutboundTestAdmission({
            store: store,
            message: message,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        await store.commitBundle({
            ...bundle,
            mutations: [...bundle.mutations, {
                kind: 'set-pending-ack',
                originPeerId: message.id.senderId,
                snapshot: {
                    msgId: message.id.msgId,
                    mode: 'hop',
                    expectedPeerIds: ['peer-1'],
                    ackedPeerIds: [],
                    outsideAudiencePeerIds: [],
                    refusedPeers: [],
                    timeoutMs: 50,
                    deadlineAtMs: 1_050,
                    firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' },
                    attempts: 0,
                    maxAttempts: 1
                },
                // A receipt that outlives its message, as a row written before Task 10 could.
                expireAtTimestamp: 1_100
            }]
        });
        const clock = { nowMs: Date.now };
        const workPort = createTestALOutboundWorkPort({ ...stores, nowMs: Date.now });
        const repair = new ALOutboundRepairAdmission({
            isQueuedCopyCarried: undefined,
            admissionStore: store,
            clock,
            controlAdmission: store.createControlAdmission({
                port: workPort,
                clock,
                settlements: () => {},
                carrier: 'ws',
                recipientAuthentication: { kind: 'carrier' },
                hopPeerIds: undefined,
                relayPeerId: undefined
            }),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: []
            }),
            planRepairMessage: undefined,
            planWaitingMessage: undefined,
            hopPeerIds: undefined,
            relayPeerId: undefined,
            diagnostics: undefined,
            settlements: () => {}
        });
        vi.setSystemTime(1_050);
        expect(await store.readSentMessage(message.id.msgId)).toBeUndefined();
        const commit = vi.spyOn(store, 'commitBundle').mockResolvedValueOnce('conflict');
        await expect(repair.retryPendingAck(message.id.msgId)).rejects.toBeInstanceOf(RetryableConflictError);
        expect(await store.readPendingAck({ originPeerId: message.id.senderId, msgId: message.id.msgId })).toBeDefined();
        await repair.retryPendingAck(message.id.msgId);
        expect(await store.readPendingAck({ originPeerId: message.id.senderId, msgId: message.id.msgId })).toBeUndefined();
        commit.mockRestore();
    });

    it('deletes the receipt of a message whose canonical row is gone, for a sender that never moved its version', async () => {
        // Pins the orphaned receipt's cleanup taking its sender from a version row that no commit of a sender whose
        // commits read nothing shared ever writes: the receipt row would stay until it expired.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('orphaned-receipt', { ttlMs: 10 });
        const bundle = await readOutboundTestAdmission({
            store,
            message,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        const receipt = {
            msgId: message.id.msgId,
            mode: 'hop' as const,
            expectedPeerIds: ['peer-1'],
            ackedPeerIds: [],
            outsideAudiencePeerIds: [],
            refusedPeers: [],
            timeoutMs: 50,
            deadlineAtMs: 1_050,
            firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' as const },
            attempts: 0,
            maxAttempts: 1
        };
        const timerId = toALOutboundAckTimeoutEffectId(receipt);
        expect(
            await store.commitBundle({
                ...bundle,
                mutations: [...bundle.mutations, {
                    kind: 'set-pending-ack',
                    originPeerId: message.id.senderId,
                    snapshot: receipt,
                    // A receipt that outlives its message's canonical row.
                    expireAtTimestamp: 1_100
                }],
                durableEffects: [...bundle.durableEffects, {
                    effectId: timerId,
                    retryAtMs: receipt.deadlineAtMs,
                    expireAtTimestamp: 1_100,
                    payload: { kind: 'ack-timeout', msgId: message.id.msgId }
                }]
            })
        ).toBe('committed');
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] }),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        vi.setSystemTime(1_050);
        expect(await store.readSentMessage(message.id.msgId)).toBeUndefined();

        await runOutboundWorkTask(runtime);

        expect((await store.readWork(toALOutboundWorkKey(store.namespace, timerId)))?.status).toBe(EntityStatus.COMPLETED);
        expect(await store.readPendingAck({ originPeerId: message.id.senderId, msgId: message.id.msgId })).toBeUndefined();
    });

    it('retains the admission fact after payload expiry until sent-message retention ends', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            decodePrepared: decodeOutboundTestPayload,
            canonicalScope: 'post-expiry-admission',
            backend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now),
            namespace: 'post-expiry-admission',
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention({
                sentMessageTtlMs: 100,
                controlHistoryTtlMs: 100
            })
        });
        const message = createOutboundMessage('post-expiry-admission', { ttlMs: 10 });
        const bundle = await readOutboundTestAdmission({
            store: store,
            message: message,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        expect(await store.commitBundle(bundle)).toBe('committed');

        vi.setSystemTime(1_010);

        expect(await store.readSentMessage(message.id.msgId)).toBeUndefined();
        expect(await store.hasSentMessageAdmission(message.id.msgId)).toBe(true);

        vi.setSystemTime(1_100);

        expect(await store.hasSentMessageAdmission(message.id.msgId)).toBe(false);
    });

    it('rejects a retained admission fact owned by another canonical scope', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const state = createInMemoryALAdmissionState();
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            decodePrepared: decodeOutboundTestPayload,
            backend: new InMemoryAdmissionBackend(state, Date.now),
            canonicalScope: 'current-session',
            namespace: 'scoped-admission',
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const message = createOutboundMessage('foreign-scope-admission');
        const bundle = await readOutboundTestAdmission({
            store: store,
            message: message,
            creationNow: () => Temporal.Now.instant(),
            clock: { nowMs: () => Date.now() }
        });
        expect(await store.commitBundle(bundle)).toBe('committed');
        const sent = state.data.get(`scoped-admission:sent:${message.id.msgId}`);
        if (sent === undefined) {
            throw new Error('Expected a retained sent-message admission fact');
        }
        const stored = sent.value as ALStoredOutboundMessage;
        state.data.set(sent.key, {
            ...sent,
            value: {
                ...stored,
                reference: { ...stored.reference, scope: 'another-session' }
            }
        });

        await expect(store.hasSentMessageAdmission(message.id.msgId))
            .rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });

    it.each(['expires-at', 'fresh-until'] as const)('bounds persisted transport work by the original %s deadline', async (algo) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const msg: ALMessage = Object.freeze({
            ...createOutboundMessage('bounded-work', { ttlMs: 10_000 }),
            qos: Object.freeze({
                expiry: Object.freeze({
                    algo,
                    opts: Object.freeze(algo === 'expires-at' ? { expiresAtMs: 2_000 } : { maxStalenessMs: 1_000 })
                })
            })
        });
        const plan: ALOutboundDispatchPlan<OutboundTestPayload> = {
            msg: msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ message: JSON.stringify(msg) }]
        };
        const read = await store.readOutgoingMessage({
            msg: msg,
            planner: () => plan,
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: 1_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });
        const before = JSON.stringify({ read, candidate });
        expect(validateALOutboundDispatch(read, candidate).left).toBeUndefined();
        expect(candidate.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(candidate.bundle?.durableEffects.map((effect) => effect.expireAtTimestamp)).toEqual([2_000]);
        if (!candidate.bundle) {
            throw new Error('Accepted transport work requires an admission bundle');
        }
        Object.freeze(candidate.bundle);
        expect(await store.commitBundle(candidate.bundle)).toBe('committed');
        expect(JSON.stringify({ read, candidate })).toBe(before);

        vi.setSystemTime(1_999);
        expect(await store.readSentMessage(msg.id.msgId)).toBeDefined();
        vi.setSystemTime(2_000);
        expect(await claimOutboundTestWork(stores, 10)).toEqual([]);
        expect(await store.readSentMessage(msg.id.msgId)).toBeUndefined();
    });

    it.each(['enqueue', 'dequeue', 'repair'] as const)('rejects expiry during the admission read before %s can create work', async (intent) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const msg = createOutboundMessage('expired-read', { ttlMs: 1_000 });
        const read = await store.readOutgoingMessage({
            msg: msg,
            planner: () => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ message: JSON.stringify(msg) }]
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: 2_000,
            intent,
            phase: 'immediate',
            options: {}
        });
        expect(candidate).toMatchObject({
            verdict: { kind: 'expired' },
            reason: 'Message expired or is too stale',
            entries: []
        });
        expect(validateALOutboundDispatch(read, candidate).left).toBeUndefined();
    });

    it('retains one canonical QueueBox row at its logical deadline before physical expansion', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const msg: ALMessage = {
            ...createOutboundMessage('queued-work', { ttlMs: 10_000 }),
            qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 1_000 } } }
        };
        const read = await store.readOutgoingMessage({
            msg: msg,
            planner: () => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const entry = QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant());
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: entry,
            dispatchAtMs: 1_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });
        expect(entry.audit.expiryTs.epochMilliseconds).toBe(2_000);
        expect(candidate.bundle?.durableEffects).toEqual([]);
        expect(candidate.bundle?.canonicalEntry).toEqual(entry);
        expect(validateALOutboundDispatch(read, candidate).left).toBeUndefined();
    });

    it.each([undefined, 3_000])('rejects a transport-work deadline of %s that would remove or extend the message bound', async (expireAtTimestamp) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const msg = createOutboundMessage('invalid-work-expiry', { ttlMs: 1_000 });
        const read = await store.readOutgoingMessage({
            msg: msg,
            planner: () => ({
                msg: msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ message: JSON.stringify(msg) }]
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const candidate = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: 1_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });
        if (!candidate.bundle) {
            throw new Error('Accepted transport work requires an admission bundle');
        }
        const invalid = {
            ...candidate,
            bundle: {
                ...candidate.bundle,
                durableEffects: candidate.bundle.durableEffects.map((effect) => ({ ...effect, expireAtTimestamp }))
            }
        };
        expect(validateALOutboundDispatch(read, invalid).left).toContainEqual(expect.objectContaining({ code: 'malformed' }));
    });
});
