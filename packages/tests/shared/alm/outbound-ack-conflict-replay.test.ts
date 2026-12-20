import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALServerControlMessage } from '@shared/al-contracts/al-control.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore,
    type ALOutboundCommitBundle
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { AL_OUTBOUND_COMMIT_ATTEMPTS } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { ALOutboundClaimRun } from '@shared/alm/outbound/lane/settle-al-outbound-claim.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createOutboundCanonicalEntry,
    createOutboundTestRuntimeFor,
    runOutboundWorkTask,
    waitUntil
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from './to-test-al-outbound-control-admission.ts';

interface ReadRepairBundleInput {
    readonly attemptIdentity: string;
    readonly creationNow: QueueBoxUtilities.CreationClock;
}

/** The foreign queue rows the durable lane admits as dequeued messages. */
const DEQUEUE_TYPE = 'WS_OUTBOX';

afterEach(() => vi.restoreAllMocks());

it.each(
    [
        { replayAtMs: 10_999, expectedState: 'acknowledged', confirmed: ['receiver'] },
        { replayAtMs: 11_000, expectedState: 'expired', confirmed: [] }
    ] as const
)(
    'settles retained ACK replay at $replayAtMs as $expectedState after a competing repair commit',
    async ({ replayAtMs, expectedState, confirmed }) => {
        let nowMs = 10_000;
        const clock = () => nowMs;
        vi.spyOn(Date, 'now').mockImplementation(clock);
        const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs));
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), clock);
        const admissionStore = createALOutboundAdmissionStore({
            backend,
            nowMs: clock,
            namespace: 'ack-conflict-replay',
            canonicalScope: 'ack-conflict-replay',
            decodePrepared: decodeOutboundTestPayload,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const message = createTrackedMessage();
        const registry = new BrowserRallarDeliveryRegistry({
            timers: createDefaultTimers(),
            nowMs: clock,
            retainTerminalMs: 60_000,
            maxEntries: 10,
            cancel() {}
        });
        onTestFinished(() => registry.releaseAll());
        const handle = registry.open({ message: message, carrier: 'rtc', readDeadlineEpochMs: clock });
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const runtime = createOutboundTestRuntimeFor({
            diagnostics: (event) => diagnostics.push(event),
            stores: { admissionStore, workQueue },
            queueEngine: new InboxOutboxEngine(),
            nowMs: clock,
            carrier: 'rtc',
            decodePreparedMessage: decodeOutboundTestPayload,
            planOutgoingMessage: planTrackedSend,
            settlements: (settlement) => registry.record(settlement),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const admitted = await runtime.enqueueIfAbsent(message);
        expect(admitted.verdict, JSON.stringify(admitted.verdict)).toMatchObject({ kind: 'admitted' });
        registry.record({
            kind: 'admission',
            msgId: message.id.msgId,
            carrier: 'rtc',
            atMs: nowMs,
            verdict: admitted.verdict,
            trackedReceiptAlgo: admitted.trackedReceiptAlgo,
            traceId: 'trace-outbound-ack-conflict-replay'
        });
        await runOutboundWorkTask(runtime);
        expect(handle.lifecycle().state).toBe('transport-accepted');

        // A repair commits after each of the ACK's reads but before its CAS. Both use production writes.
        const repairs = competeWithRepairs(backend, admissionStore, message);
        repairs.lose(AL_OUTBOUND_COMMIT_ATTEMPTS, 'initial-conflict');
        // What is pinned is the conflict replay, not the proof: the ACK's speaker is taken as its carrier authenticates it.
        const control = createTestALOutboundControlAdmission({
            admissionStore,
            workQueue,
            nowMs: clock,
            carrier: 'rtc',
            recipientAuthentication: { kind: 'carrier' },
            settlements: () => {
                throw new Error('A conflicted ACK must not settle before replay');
            }
        });
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'ack', senderId: 'receiver', ts: nowMs, traceId: 'trace-outbound-ack-conflict-replay' },
            toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                originPeerId: 'sender',
                logicalRecipientPeerId: 'receiver',
                fromPeerId: 'receiver',
                toPeerId: 'sender',
                status: 'delivered',
                observedAtEpochMs: nowMs,
                carrier: 'rtc'
            })
        );
        expect(await control.admit(toTestALOutboundControlAdmission(ack, 'peer', undefined))).toEqual({ kind: 'pending-control' });
        const page = await workQueue.readWorkPage({
            typeId: toALOutboundWorkType(admissionStore.namespace),
            status: EntityStatus.NEW,
            maxToRead: 10,
            order: 'key',
            cursor: null
        });
        const pending = [];
        for (const entry of page.entries) {
            const work = await admissionStore.readWorkSnapshot(entry, undefined);
            if (work.payload.kind === 'admit-control') {
                pending.push(entry);
            }
        }
        expect(pending).toHaveLength(1);
        expect(handle.lifecycle().state).toBe('transport-accepted');

        nowMs = 10_001;
        repairs.lose(AL_OUTBOUND_COMMIT_ATTEMPTS, 'replay-conflict');
        await runOutboundWorkTask(runtime);
        expect(await workQueue.getItem(pending[0]!.key)).toMatchObject({
            status: EntityStatus.RETRY,
            dequeueAudit: { attempts: 1 }
        });
        expect(handle.lifecycle().state).toBe('transport-accepted');
        // A second engine turn at the same time cannot consume the queued retry's backoff.
        await runOutboundWorkTask(runtime);
        expect((await workQueue.getItem(pending[0]!.key))?.dequeueAudit.attempts).toBe(1);

        nowMs = replayAtMs;
        await runOutboundWorkTask(runtime);

        expect(handle.lifecycle()).toMatchObject({
            state: expectedState,
            expiresAtMs: 11_000,
            evidence: { confirmedRecipientPeerIds: confirmed }
        });
        expect(await workQueue.getItem(pending[0]!.key)).toMatchObject({
            status: EntityStatus.COMPLETED,
            dequeueAudit: { attempts: 2 }
        });
        expect(message.constraints?.expiresAtMs).toBe(11_000);
        // A batch's own selection claimed each replay: one run each, none expedited.
        const replays = diagnostics.flatMap((event) =>
            event.kind === 'control-admission' && event.msgId === 'ack' ? [{ admission: event.admission, run: event.run }] : []
        );
        expect(replays.length).toBeGreaterThan(0);
        expect(replays).toEqual(replays.map(() => ({ admission: 'replay', run: 1 })));
    }
);

// A peer ACK and a server receipt each park on their third lost commit; each further one is a replay's in the batch.
// `replayLosses` is what each replay run lost; a run that lost all three of its attempts answers `retry`.
it.each(
    [
        { path: 'peer ACK', lostCommits: 3, state: 'acknowledged', confirmed: ['receiver'], replayLosses: [0] },
        { path: 'peer ACK', lostCommits: 7, state: 'acknowledged', confirmed: ['receiver'], replayLosses: [3, 1] },
        // Its three runs of three attempts spent, the replay's retry waits for the batch's release.
        { path: 'peer ACK', lostCommits: 12, state: 'transport-accepted', confirmed: [], replayLosses: [3, 3, 3] },
        { path: 'server receipt', lostCommits: 3, state: 'acknowledged', confirmed: ['receiver'], replayLosses: [0] },
        { path: 'server receipt', lostCommits: 5, state: 'acknowledged', confirmed: ['receiver'], replayLosses: [2] },
        // Each run makes three attempts: the first replay loses all of its own and the batch runs it again.
        { path: 'server receipt', lostCommits: 7, state: 'acknowledged', confirmed: ['receiver'], replayLosses: [3, 1] }
    ] as const
)(
    'reads a parked $path that lost $lostCommits commits as $state when the claim queued behind the in-flight one starts',
    async ({ path, lostCommits, state, confirmed, replayLosses }) => {
        const replayRuns = replayLosses.map((_, index) => index + 1);
        const nowMs = 10_000;
        const clock = () => nowMs;
        vi.spyOn(Date, 'now').mockImplementation(clock);
        const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs));
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), clock);
        const admissionStore = createALOutboundAdmissionStore({
            backend,
            nowMs: clock,
            namespace: 'parked-ack-in-flight-batch',
            canonicalScope: 'parked-ack-in-flight-batch',
            decodePrepared: decodeOutboundTestPayload,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention()
        });
        const message = createTrackedMessage();
        const held = { ...createTrackedMessage(), id: { ...message.id, msgId: 'held' } };
        const registry = new BrowserRallarDeliveryRegistry({
            timers: createDefaultTimers(),
            nowMs: clock,
            retainTerminalMs: 60_000,
            maxEntries: 10,
            cancel() {}
        });
        onTestFinished(() => registry.releaseAll());
        const handle = registry.open({ message, carrier: 'rtc', readDeadlineEpochMs: clock });
        // Each copy of the held message keeps its claim in flight until its gate opens: the batch's slowness.
        const gates = new Map<string, () => void>();
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const runtime = createOutboundTestRuntimeFor({
            diagnostics: (event) => diagnostics.push(event),
            stores: { admissionStore, workQueue },
            queueEngine: new InboxOutboxEngine(),
            nowMs: clock,
            carrier: 'rtc',
            decodePreparedMessage: decodeOutboundTestPayload,
            planOutgoingMessage: (msg) =>
                msg.id.msgId === held.id.msgId
                    ? { ...planTrackedSend(msg), preparedMessages: [{ copy: 'first' }, { copy: 'second' }] }
                    : planTrackedSend(msg),
            settlements: (settlement) => registry.record(settlement),
            sendPreparedMessage: (prepared) =>
                prepared.copy === undefined
                    ? Promise.resolve({ status: 'sent', submissionAttempted: true })
                    : new Promise<ALOutboundPreparedSendResult>((resolve) => {
                        gates.set(prepared.copy!, () => resolve({ status: 'sent', submissionAttempted: true }));
                    })
        });
        onTestFinished(() => [...gates.values()].forEach((open) => open()));
        const admitted = await runtime.enqueueIfAbsent(message);
        registry.record({
            kind: 'admission',
            msgId: message.id.msgId,
            carrier: 'rtc',
            atMs: nowMs,
            verdict: admitted.verdict,
            trackedReceiptAlgo: admitted.trackedReceiptAlgo,
            traceId: 'trace-outbound-ack-conflict-replay'
        });
        await runOutboundWorkTask(runtime);
        expect(handle.lifecycle().state).toBe('transport-accepted');

        await runtime.enqueueIfAbsent(held);
        await waitUntil(() => gates.has('first'));
        // Each lost commit is a competing repair committed after the ACK's read and before its write.
        const repairs = competeWithRepairs(backend, admissionStore, message);
        repairs.lose(lostCommits, 'in-flight-conflict');
        // The control arrives while the batch's first claim is in flight; the batch admits it in its turn after that
        // claim, where it loses its commits and parks, and replays it before the claim queued behind.
        const parked = path === 'peer ACK'
            ? runtime.acceptControlMessage(toDeliveredAck(message, nowMs), 'peer')
            : runtime.acceptServerControl(toCompleteServerReceipt(message, nowMs));
        gates.get('first')!();
        expect(await parked).toEqual({ kind: 'pending-control' });
        expect(handle.lifecycle().state).toBe('transport-accepted');
        await waitUntil(() => gates.has('second'));

        expect(handle.lifecycle()).toMatchObject({ state, evidence: { confirmedRecipientPeerIds: confirmed } });
        expect(repairs.committed()).toBe(lostCommits);
        gates.get('second')!();
        await waitUntil(() => diagnostics.some((event) => event.kind === 'effect-drain' && event.claims.some(isReplay)));
        const drainIndex = diagnostics.findIndex((event) => event.kind === 'effect-drain' && event.claims.some(isReplay));
        const drain = diagnostics[drainIndex];
        const replays = drain?.kind === 'effect-drain' ? drain.claims.filter(isReplay) : [];
        expect(new Set(replays.map((claim) => claim.effectId)).size).toBe(1);
        expect(replays.map(({ expedited, run }) => ({ expedited, run }))).toEqual(replayRuns.map((run) => ({ expedited: true, run })));
        // Each run states what it answered and the fence its lost commits lost on: the message's own version, through
        // the peer control's admission or the receipt's bundle commit; the drain states every loss of the store so far.
        const write = path === 'peer ACK' ? 'control-admission' : 'bundle';
        expect(replays.map(({ outcome, retryReason, commitConflicts }) => ({ outcome, retryReason, commitConflicts })))
            .toEqual(replayLosses.map((lost) => ({
                outcome: lost === 3 ? 'retry' : 'completed',
                retryReason: lost === 3 ? 'retry' : 'none',
                commitConflicts: lost === 0 ? [] : [{ write, fence: 'message-version', count: lost }]
            })));
        expect(drain?.kind === 'effect-drain' ? drain.commitConflicts : undefined).toEqual([
            { write, fence: 'message-version', count: lostCommits }
        ]);
        // The parked admission states itself direct; each run of its replay in the batch states itself expedited.
        const parkedMsgId = path === 'peer ACK' ? 'ack' : 'receipt';
        const admissions = diagnostics.slice(0, drainIndex).flatMap((event) =>
            event.kind === 'control-admission' && event.msgId === parkedMsgId ? [{ admission: event.admission, run: event.run }] : []
        );
        expect(admissions).toEqual([
            { admission: 'direct', run: undefined },
            ...replayRuns.map((run) => ({ admission: 'expedited', run }))
        ]);
    }
);

it('names one parked control\'s replay to a batch with one ordinary claim left, and holds the other to the next selection', async () => {
    const nowMs = 10_000;
    const clock = () => nowMs;
    vi.spyOn(Date, 'now').mockImplementation(clock);
    const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs));
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), clock);
    const admissionStore = createALOutboundAdmissionStore({
        backend,
        nowMs: clock,
        namespace: 'two-parked-controls',
        canonicalScope: 'two-parked-controls',
        decodePrepared: decodeOutboundTestPayload,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const message = createTrackedMessage();
    const held = { ...createTrackedMessage(), id: { ...message.id, msgId: 'held' } };
    const gates = new Map<string, () => void>();
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const runtime = createOutboundTestRuntimeFor({
        diagnostics: (event) => diagnostics.push(event),
        stores: { admissionStore, workQueue },
        queueEngine: new InboxOutboxEngine(),
        nowMs: clock,
        carrier: 'rtc',
        decodePreparedMessage: decodeOutboundTestPayload,
        planOutgoingMessage: (msg) =>
            msg.id.msgId === held.id.msgId
                ? { ...planTrackedSend(msg), preparedMessages: [{ copy: 'first' }, { copy: 'second' }] }
                : planTrackedSend(msg),
        sendPreparedMessage: (prepared) =>
            prepared.copy === undefined
                ? Promise.resolve({ status: 'sent', submissionAttempted: true })
                : new Promise<ALOutboundPreparedSendResult>((resolve) => {
                    gates.set(prepared.copy!, () => resolve({ status: 'sent', submissionAttempted: true }));
                })
    });
    onTestFinished(() => [...gates.values()].forEach((open) => open()));
    await runtime.enqueueIfAbsent(message);
    await runOutboundWorkTask(runtime);
    await runtime.enqueueIfAbsent(held);
    await waitUntil(() => gates.has('first'));
    // Both controls arrive while the batch's first copy is in flight, and each loses its three commits and parks: the
    // second copy is the batch's last ordinary claim, so one place is open before it.
    competeWithRepairs(backend, admissionStore, message).lose(2 * AL_OUTBOUND_COMMIT_ATTEMPTS, 'in-flight-conflict');
    const parked = [
        runtime.acceptControlMessage(toDeliveredAck(message, nowMs), 'peer'),
        runtime.acceptServerControl(toCompleteServerReceipt(message, nowMs))
    ];
    gates.get('first')!();
    expect(await Promise.all(parked)).toEqual([{ kind: 'pending-control' }, { kind: 'pending-control' }]);
    await waitUntil(() => gates.has('second'));
    gates.get('second')!();
    const readReplayDrains = () =>
        diagnostics.flatMap((event) => event.kind === 'effect-drain' && event.claims.some(isReplay) ? [event.claims.filter(isReplay)] : []);
    await waitUntil(() => readReplayDrains().flat().length === 2);

    // The ACK took the open place and replayed in the copies' batch; the receipt waited for the next batch's selection.
    expect(readReplayDrains().map((claims) => claims.map(({ expedited }) => expedited))).toEqual([[true], [false]]);
    const replayAdmissions = diagnostics.flatMap((event) =>
        event.kind === 'control-admission' && event.admission !== 'direct' ? [[event.msgId, event.admission]] : []
    );
    expect(replayAdmissions).toEqual([['ack', 'expedited'], ['receipt', 'replay']]);
});

// A selection's dequeued rows admit as one group when it holds two or more, and that group opens no place: with one
// ordinary claim beside it, that claim is the batch's last. A lone dequeued row runs alone and counts as an ordinary claim.
it.each(
    [
        { selection: 'two dequeued rows and one ordinary claim', dequeued: 2, admission: 'replay' },
        { selection: 'one dequeued row and one ordinary claim', dequeued: 1, admission: 'expedited' }
    ] as const
)('opens a place for a control parked during the first claim that runs alone in a selection of $selection: $admission', async ({ dequeued, admission }) => {
    const nowMs = 10_000;
    const clock = () => nowMs;
    vi.spyOn(Date, 'now').mockImplementation(clock);
    const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs));
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), clock);
    const admissionStore = createALOutboundAdmissionStore({
        backend,
        nowMs: clock,
        namespace: 'dequeue-group-places',
        canonicalScope: 'dequeue-group-places',
        decodePrepared: decodeOutboundTestPayload,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const message = createTrackedMessage();
    const held = { ...createTrackedMessage(), id: { ...message.id, msgId: 'held' } };
    const queued = Array.from({ length: dequeued }, (_, index) => toDequeuedMessage(`dequeued-${index}`, nowMs));
    // The selection's first claim that runs alone stays in flight until released, past its commit: the lone dequeued
    // row after its admission, else the held message's copy in its send. A group's rows are never held.
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const holdFirstClaim = async (): Promise<void> => {
        entered.resolve();
        await release.promise;
    };
    onTestFinished(() => release.resolve());
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const runtime = createOutboundTestRuntimeFor({
        diagnostics: (event) => diagnostics.push(event),
        stores: { admissionStore, workQueue },
        queueEngine: new InboxOutboxEngine(),
        nowMs: clock,
        carrier: 'rtc',
        dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDefaultALOutboundDequeueResilience() },
        afterDequeueAdmission: async () => {
            if (dequeued === 1) {
                await holdFirstClaim();
            }
        },
        decodePreparedMessage: decodeOutboundTestPayload,
        planOutgoingMessage: (msg) =>
            msg.id.msgId === message.id.msgId
                ? planTrackedSend(msg)
                : { msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ copy: msg.id.msgId }] },
        sendPreparedMessage: async (prepared) => {
            if (prepared.copy === held.id.msgId && dequeued > 1) {
                await holdFirstClaim();
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    await runtime.enqueueIfAbsent(message);
    await runOutboundWorkTask(runtime);
    // The dequeued rows wait unannounced, so the batch the held message's commit starts selects them with its copy.
    for (const queuedMessage of queued) {
        await workQueue.enqueueIfAbsent(
            QueueBoxUtilities.toResourceEntryFromMsg(queuedMessage, DEQUEUE_TYPE, Temporal.Instant.fromEpochMilliseconds(nowMs))
        );
    }
    await runtime.enqueueIfAbsent(held);
    await entered.promise;
    const repairs = competeWithRepairs(backend, admissionStore, message);
    repairs.lose(AL_OUTBOUND_COMMIT_ATTEMPTS, 'in-flight-conflict');
    const parked = runtime.acceptControlMessage(toDeliveredAck(message, nowMs), 'peer');
    release.resolve();
    expect(await parked).toEqual({ kind: 'pending-control' });
    await waitUntil(() => diagnostics.some((event) => event.kind === 'control-admission' && event.msgId === 'ack' && event.admission !== 'direct'));

    expect(repairs.committed()).toBe(AL_OUTBOUND_COMMIT_ATTEMPTS);
    // One selection claimed the dequeued rows and the held message's copy.
    const selected = diagnostics.flatMap((event) =>
        event.kind === 'effect-drain' && event.claims.some((claim) => claim.payloadKind === 'dequeue-message')
            ? [event.claims.filter((claim) => !isReplay(claim)).map((claim) => claim.payloadKind).sort()]
            : []
    );
    expect(selected).toEqual([[...Array.from({ length: dequeued }, () => 'dequeue-message'), 'send-prepared']]);
    const replayAdmissions = diagnostics.flatMap((event) =>
        event.kind === 'control-admission' && event.admission !== 'direct' ? [[event.msgId, event.admission]] : []
    );
    expect(replayAdmissions).toEqual([['ack', admission]]);
});

it('spends no place on a repeat of a parked control already named to the batch: the next control\'s replay takes it', async () => {
    const nowMs = 10_000;
    const clock = () => nowMs;
    vi.spyOn(Date, 'now').mockImplementation(clock);
    const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs));
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), clock);
    const admissionStore = createALOutboundAdmissionStore({
        backend,
        nowMs: clock,
        namespace: 'repeated-parked-control',
        canonicalScope: 'repeated-parked-control',
        decodePrepared: decodeOutboundTestPayload,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const message = createTrackedMessage();
    const held = { ...createTrackedMessage(), id: { ...message.id, msgId: 'held' } };
    const gates = new Map<string, () => void>();
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const runtime = createOutboundTestRuntimeFor({
        diagnostics: (event) => diagnostics.push(event),
        stores: { admissionStore, workQueue },
        queueEngine: new InboxOutboxEngine(),
        nowMs: clock,
        carrier: 'rtc',
        decodePreparedMessage: decodeOutboundTestPayload,
        planOutgoingMessage: (msg) =>
            msg.id.msgId === held.id.msgId
                ? { ...planTrackedSend(msg), preparedMessages: [{ copy: 'first' }, { copy: 'second' }, { copy: 'third' }] }
                : planTrackedSend(msg),
        sendPreparedMessage: (prepared) =>
            prepared.copy === undefined
                ? Promise.resolve({ status: 'sent', submissionAttempted: true })
                : new Promise<ALOutboundPreparedSendResult>((resolve) => {
                    gates.set(prepared.copy!, () => resolve({ status: 'sent', submissionAttempted: true }));
                })
    });
    onTestFinished(() => [...gates.values()].forEach((open) => open()));
    await runtime.enqueueIfAbsent(message);
    await runOutboundWorkTask(runtime);
    await runtime.enqueueIfAbsent(held);
    await waitUntil(() => gates.has('first'));
    // The ACK, a repeat of it and the receipt arrive while the first copy is in flight, and each loses its three commits
    // and parks. The ACK takes the open place; the repeat answers from the ACK's slot, a row already named to the batch.
    competeWithRepairs(backend, admissionStore, message).lose(3 * AL_OUTBOUND_COMMIT_ATTEMPTS, 'in-flight-conflict');
    const parked = [
        runtime.acceptControlMessage(toDeliveredAck(message, nowMs), 'peer'),
        runtime.acceptControlMessage(toDeliveredAck(message, nowMs), 'peer'),
        runtime.acceptServerControl(toCompleteServerReceipt(message, nowMs))
    ];
    gates.get('first')!();
    expect(await Promise.all(parked)).toEqual([{ kind: 'pending-control' }, { kind: 'pending-control' }, { kind: 'pending-control' }]);
    await waitUntil(() => gates.has('second'));
    gates.get('second')!();
    await waitUntil(() => gates.has('third'));
    gates.get('third')!();
    const readReplayDrains = () =>
        diagnostics.flatMap((event) => event.kind === 'effect-drain' && event.claims.some(isReplay) ? [event.claims.filter(isReplay)] : []);
    await waitUntil(() => readReplayDrains().flat().length === 2);

    // The second copy's place went to the receipt, so both replays ran expedited in the copies' batch.
    expect(readReplayDrains().map((claims) => claims.map(({ expedited }) => expedited))).toEqual([[true, true]]);
    const replayAdmissions = diagnostics.flatMap((event) =>
        event.kind === 'control-admission' && event.admission !== 'direct' ? [[event.msgId, event.admission]] : []
    );
    expect(replayAdmissions).toEqual([['ack', 'expedited'], ['receipt', 'expedited']]);
});

interface CompetingRepairs {
    /** The next `count` writes each lose to a repair of the message committed just before them. */
    lose(count: number, attemptIdentity: string): void;
    committed(): number;
}

/** Repairs of `message` that commit between a control's read and its write, as a concurrent repair would. */
function competeWithRepairs(
    backend: InMemoryAdmissionBackend,
    admissionStore: ALOutboundAdmissionStore<OutboundTestPayload>,
    message: ALMessage
): CompetingRepairs {
    const write = backend.write.bind(backend);
    let owed = 0;
    let committed = 0;
    let identity = '';
    let competing = false;
    vi.spyOn(backend, 'write').mockImplementation(async (operation, deadline) => {
        if (!competing && owed > 0) {
            competing = true;
            owed -= 1;
            committed += 1;
            const repairBundle = await readRepairBundle(admissionStore, message, {
                attemptIdentity: `${identity}-${committed}`,
                creationNow: Temporal.Now.instant
            });
            expect(await admissionStore.commitBundle(repairBundle)).toBe('committed');
            competing = false;
        }
        return await write(operation, deadline);
    });
    return {
        lose: (count, attemptIdentity) => {
            owed += count;
            identity = attemptIdentity;
        },
        committed: () => committed
    };
}

function isReplay(claim: ALOutboundClaimRun): boolean {
    return claim.payloadKind === 'admit-control';
}

function toDequeuedMessage(resourceId: string, nowMs: number): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: nowMs,
        senderId: 'server',
        route: { topicId: 'chat', resourceId, contextId: 'conversation' },
        toPeerId: 'receiver',
        typeId: 'chat.text',
        resource: { text: resourceId },
        options: { ttlMs: 30_000 }
    });
}

function toCompleteServerReceipt(message: ALMessage, nowMs: number): ALMessage {
    return newALServerControlMessage({ v: 4, msgId: 'receipt', senderId: 'server', ts: nowMs, traceId: 'trace-outbound-ack-conflict-replay' }, {
        type: 'receipt',
        payload: {
            msgId: message.id.msgId,
            originPeerId: 'sender',
            expectedRecipientPeerIds: ['receiver'],
            confirmedRecipientPeerIds: ['receiver'],
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 1,
            phase: 'complete',
            observedAtEpochMs: nowMs
        }
    });
}

function toDeliveredAck(message: ALMessage, nowMs: number): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack', senderId: 'receiver', ts: nowMs, traceId: 'trace-outbound-ack-conflict-replay' },
        toTestALAckPayload({
            ackedMsgId: message.id.msgId,
            originPeerId: 'sender',
            logicalRecipientPeerId: 'receiver',
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            status: 'delivered',
            observedAtEpochMs: nowMs,
            carrier: 'rtc'
        })
    );
}

async function readRepairBundle(
    admissionStore: ALOutboundAdmissionStore<OutboundTestPayload>,
    message: ALMessage,
    input: ReadRepairBundleInput
): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    const read = await admissionStore.readOutgoingMessage({
        msg: message,
        planner: planTrackedSend,
        observedCanonicalEntry: undefined,
        intent: 'repair',
        stampsAppliedSupersedence: false
    });
    const computed = computeALOutboundDispatch({
        read,
        outboxEntry: createOutboundCanonicalEntry(admissionStore, message, input.creationNow()),
        dispatchAtMs: read.nowMs,
        intent: 'repair',
        phase: 'immediate',
        options: { attemptIdentity: input.attemptIdentity }
    });
    if (!computed.bundle) {
        throw new Error('Expected a competing repair candidate');
    }
    return computed.bundle;
}

function createTrackedMessage(): ALMessage {
    return {
        id: { v: 4, msgId: 'data', senderId: 'sender', ts: 10_000, traceId: 'trace-outbound-ack-conflict-replay' },
        route: { topicId: 'chat', resourceId: 'data', contextId: 'conversation' },
        payload: { typeId: 'chat.text', resource: '{}' },
        targets: { mode: 'unicast', toPeerId: 'receiver' },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        constraints: { expiresAtMs: 11_000 }
    };
}

function planTrackedSend(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send' }],
        ackTracking: {
            enabled: true,
            mode: 'receiver',
            timeoutMs: 2_000,
            maxAttempts: 3,
            expectedPeerIds: ['receiver'],
            nextHopPeerIds: ['receiver']
        }
    };
}
