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
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALReceiptControlMessage } from '@shared/al-contracts/al-control.ts';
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
import type { ALOutboundClaimRun } from '@shared/alm/outbound/lane/settle-al-outbound-claim.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createOutboundCanonicalEntry,
    createOutboundTestRuntimeFor,
    runOutboundWorkTask,
    waitUntil
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

interface ReadRepairBundleInput {
    readonly attemptIdentity: string;
    readonly creationNow: QueueBoxUtilities.CreationClock;
}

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

        // The repair commits after the ACK's read but before its CAS. Both use production writes.
        const repairBundle = await readRepairBundle(admissionStore, message, { attemptIdentity: 'initial-conflict', creationNow: Temporal.Now.instant });
        const write = backend.write.bind(backend);
        vi.spyOn(backend, 'write').mockImplementationOnce(async (operation, deadline) => {
            expect(await admissionStore.commitBundle(repairBundle)).toBe('committed');
            return await write(operation, deadline);
        });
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
        expect(await control.admit(ack, 'peer')).toEqual({ kind: 'pending-control' });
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
        const competingReplayRepair = await readRepairBundle(admissionStore, message, {
            attemptIdentity: 'replay-conflict',
            creationNow: Temporal.Now.instant
        });
        vi.spyOn(backend, 'write').mockImplementationOnce(async (operation, deadline) => {
            expect(await admissionStore.commitBundle(competingReplayRepair)).toBe('committed');
            return await write(operation, deadline);
        });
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

// A peer ACK parks on its first lost commit and a server receipt on its third; each further one is a replay's in the batch.
it.each(
    [
        { path: 'peer ACK', lostCommits: 1, state: 'acknowledged', confirmed: ['receiver'], replayRuns: [1] },
        { path: 'peer ACK', lostCommits: 3, state: 'acknowledged', confirmed: ['receiver'], replayRuns: [1, 2, 3] },
        // Its three runs spent, the replay's retry waits for the batch's release.
        { path: 'peer ACK', lostCommits: 4, state: 'transport-accepted', confirmed: [], replayRuns: [1, 2, 3] },
        { path: 'server receipt', lostCommits: 3, state: 'acknowledged', confirmed: ['receiver'], replayRuns: [1] },
        { path: 'server receipt', lostCommits: 5, state: 'acknowledged', confirmed: ['receiver'], replayRuns: [1] },
        // Each run makes three attempts: the first replay loses all of its own and the batch runs it again.
        { path: 'server receipt', lostCommits: 7, state: 'acknowledged', confirmed: ['receiver'], replayRuns: [1, 2] }
    ] as const
)(
    'reads a parked $path that lost $lostCommits commits as $state when the claim queued behind the in-flight one starts',
    async ({ path, lostCommits, state, confirmed, replayRuns }) => {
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
        const write = backend.write.bind(backend);
        let competingRepairs = 0;
        let competing = false;
        vi.spyOn(backend, 'write').mockImplementation(async (operation, deadline) => {
            if (!competing && competingRepairs < lostCommits) {
                competing = true;
                competingRepairs += 1;
                const repairBundle = await readRepairBundle(admissionStore, message, {
                    attemptIdentity: `in-flight-conflict-${competingRepairs}`,
                    creationNow: Temporal.Now.instant
                });
                expect(await admissionStore.commitBundle(repairBundle)).toBe('committed');
                competing = false;
            }
            return await write(operation, deadline);
        });
        const parked = path === 'peer ACK'
            ? runtime.acceptControlMessage(toDeliveredAck(message, nowMs), 'peer')
            : runtime.acceptReceipt(toCompleteServerReceipt(message, nowMs));
        expect(await parked).toEqual({ kind: 'pending-control' });
        expect(handle.lifecycle().state).toBe('transport-accepted');

        gates.get('first')!();
        await waitUntil(() => gates.has('second'));

        expect(handle.lifecycle()).toMatchObject({ state, evidence: { confirmedRecipientPeerIds: confirmed } });
        expect(competingRepairs).toBe(lostCommits);
        gates.get('second')!();
        await waitUntil(() => diagnostics.some((event) => event.kind === 'effect-drain' && event.claims.some(isReplay)));
        const drainIndex = diagnostics.findIndex((event) => event.kind === 'effect-drain' && event.claims.some(isReplay));
        const drain = diagnostics[drainIndex];
        const replays = drain?.kind === 'effect-drain' ? drain.claims.filter(isReplay) : [];
        expect(new Set(replays.map((claim) => claim.effectId)).size).toBe(1);
        expect(replays.map(({ expedited, run }) => ({ expedited, run }))).toEqual(replayRuns.map((run) => ({ expedited: true, run })));
        // The parked admission states itself direct; each run of its replay in the batch states itself expedited.
        const parkedMsgId = path === 'peer ACK' ? 'ack' : 'receipt';
        const admissions = diagnostics.slice(0, drainIndex).flatMap((event) =>
            event.kind === 'control-admission' && event.msgId === parkedMsgId ? [{ admission: event.admission, run: event.run }] : []
        );
        expect(admissions).toEqual([
            { admission: 'direct', run: undefined },
            ...replayRuns.map((run) => ({ admission: 'expedited', run }))
        ]);
        // Measurement build: the parked admission names the fence it lost, joined to its claims by `effectId`.
        const [direct] = diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === parkedMsgId ? [event] : []);
        expect(direct?.timing).toMatchObject({
            effectId: replays[0]!.effectId,
            parkReason: path === 'peer ACK' ? 'version-moved' : 'receipt-conflicts',
            commitAttemptCount: path === 'peer ACK' ? 1 : 3
        });
    }
);

function isReplay(claim: ALOutboundClaimRun): boolean {
    return claim.payloadKind === 'admit-control';
}

function toCompleteServerReceipt(message: ALMessage, nowMs: number): ALMessage {
    return newALReceiptControlMessage(
        { v: 4, msgId: 'receipt', senderId: 'server', ts: nowMs, traceId: 'trace-outbound-ack-conflict-replay' },
        {
            msgId: message.id.msgId,
            originPeerId: 'sender',
            expectedRecipientPeerIds: ['receiver'],
            confirmedRecipientPeerIds: ['receiver'],
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 1,
            phase: 'complete',
            observedAtEpochMs: nowMs
        }
    );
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
