import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALAdmissionReadSession, ALAdmissionWorkWriteContext } from '@shared/alm/al-admission-work-backend.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import type { ALOutboundCommitBundle, ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundSentPositionKey } from '@shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts';
import { decodeALOutboundTrackPositionRow } from '@shared/alm/outbound/admission/decode-al-outbound-track-position-row.ts';
import { toALOutboundCanonicalKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { EntityStatus, toKeyAsString, type Key, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    loseOutboundCommitAttempts,
    OUTBOUND_TEST_SEND_PLANNER,
    readOutboundTestAdmission,
    runOutboundWorkTask,
    waitForOutboundWorkDrained,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const NAMESPACE = 'outbound-test';
const PROOF = { alg: 'ES256', keyId: 'k'.repeat(43), signature: 'Q'.repeat(86) } as const;

/** The admission of an origin that finalizes the audience: it records every recipient the frame is frozen to. */
const RECORDING_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => ({
    ...OUTBOUND_TEST_SEND_PLANNER(msg, authority),
    recordsSentPositions: msg.targets?.mode === 'multicast' ? msg.targets.recipientPeerIds : undefined
});

/** The recording origin's admission of a latest-wins track: each frame replaces the one before it. */
const LATEST_WINS_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => ({
    ...RECORDING_PLANNER(msg, authority),
    supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'feed-slot' }
});

/** The latest-wins origin of a star: its copies to the first hops `b` and `c` each serve that hop alone. */
const STAR_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => ({
    ...LATEST_WINS_PLANNER(msg, authority),
    preparedMessages: [{ peer: 'b' }, { peer: 'c' }],
    servedRecipientPeerIds: [['b'], ['c']]
});

type SignAdmittedMessage = NonNullable<ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['signAdmittedMessage']>;

interface RecordingRuntime {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly sent: ALMessage[];
    readonly signed: ALMessage[];
}

describe('the sent positions an admission records on its track', () => {
    it('stamps the first frame of a track with an empty record and moves each recipient to its sequence', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime } = createRecordingRuntime(stores);

        const admitted = await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(admitted.message.ordering).toEqual({ orderingKey: 'feed', epoch: 1, seq: 1, priorSeqByRecipient: {} });
        expect(await readSentPositions(stores, admitted.message, ['b', 'c'])).toEqual({ b: 1, c: 1 });
        expect((await stores.admissionStore.readStoredMessage(admitted.message.id.msgId))?.sentPositions).toEqual({ b: 0, c: 0 });
    });

    it('stamps the next frame to the same audience with an empty record', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime } = createRecordingRuntime(stores);
        await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));

        const admitted = await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b', 'c']));

        expect(admitted.message.ordering?.priorSeqByRecipient).toEqual({});
        expect(await readSentPositions(stores, admitted.message, ['b', 'c'])).toEqual({ b: 2, c: 2 });
    });

    it('names in the record a recipient a frame of the track left out, with the last sequence it was sent', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime } = createRecordingRuntime(stores);
        await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));
        await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b']));

        const admitted = await runtime.enqueueIfAbsent(createFeedFrame('seq-3', 3, ['b', 'c']));

        expect(admitted.message.ordering?.priorSeqByRecipient).toEqual({ c: 1 });
        expect(await readSentPositions(stores, admitted.message, ['b', 'c'])).toEqual({ b: 3, c: 3 });
    });

    it('records nothing for a plan that states no recipients, nor for a frame with no track', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime } = createRecordingRuntime(stores);
        const unkeyed = createFeedFrame('unkeyed', 1, ['b']);

        const admitted = await runtime.enqueueIfAbsent({ ...unkeyed, ordering: undefined });

        expect(admitted.message.ordering).toBeUndefined();
        const unrecording = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: OUTBOUND_TEST_SEND_PLANNER,
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const keyed = await unrecording.enqueueIfAbsent(createFeedFrame('keyed', 1, ['b']));
        expect(keyed.message.ordering).toEqual({ orderingKey: 'feed', epoch: 1, seq: 1 });
        expect(await readSentPositions(stores, keyed.message, ['b'])).toEqual({ b: 0 });
        expect((await stores.admissionStore.readStoredMessage(keyed.message.id.msgId))?.sentPositions).toBeNull();
    });

    it('answers a re-admission with the stored envelope: its record is not recomputed and its proof not re-signed', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime } = createRecordingRuntime(stores, createCountingSigner());
        await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));
        await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b']));
        const frame = createFeedFrame('seq-3', 3, ['b', 'c']);
        const admitted = await runtime.enqueueIfAbsent(frame);
        // A later frame moves both recipients past seq 3, so a re-read would stamp `{}` and a re-sign a new proof.
        await runtime.enqueueIfAbsent(createFeedFrame('seq-4', 4, ['b', 'c']));

        const again = await runtime.enqueueIfAbsent(frame);

        expect(admitted.message.ordering?.priorSeqByRecipient).toEqual({ c: 1 });
        expect(again.verdict.kind).toBe('duplicate');
        expect(again.message.ordering).toEqual(admitted.message.ordering);
        expect(again.message.proof).toEqual(admitted.message.proof);
        expect((await stores.admissionStore.readSentMessage(frame.id.msgId))?.msg).toEqual(admitted.message);
        expect(await readSentPositions(stores, admitted.message, ['b', 'c'])).toEqual({ b: 4, c: 4 });
        // The row keeps the positions its first admission read: a stored row never records again.
        expect((await stores.admissionStore.readStoredMessage(frame.id.msgId))?.sentPositions).toEqual({ b: 2, c: 1 });
    });

    it('records once when a lost fence retries the admission: the replay reads the positions the winner moved', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime, sent } = createRecordingRuntime(stores);
        const early = createFeedFrame('early', 1, ['b', 'c']);
        const late = createFeedFrame('late', 2, ['b', 'c']);
        // The earlier frame of the track commits before the first attempt, and another commit of the message before
        // each later one, so every attempt loses a fence it took and the admission retains its request.
        loseOutboundCommitAttempts(stores.admissionStore, async (commit) => {
            const bundle = await readOutboundTestAdmission({
                store: stores.admissionStore,
                message: early,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() },
                planner: RECORDING_PLANNER
            });
            expect(await commit(bundle)).toBe('committed');
        });

        const pending = await runtime.enqueueIfAbsent(late);

        expect(pending.verdict.kind).toBe('pending');
        expect(pending.message.ordering).toEqual({ orderingKey: 'feed', epoch: 1, seq: 2 });
        expect((await readCanonicalMessage(stores, late)).ordering).toEqual({ orderingKey: 'feed', epoch: 1, seq: 2 });

        await runOutboundWorkTask(runtime);
        await waitForOutboundWorkDrained(stores);

        const stored = await stores.admissionStore.readSentMessage(late.id.msgId);
        expect(stored?.msg.ordering).toEqual({ orderingKey: 'feed', epoch: 1, seq: 2, priorSeqByRecipient: {} });
        expect((await readCanonicalMessage(stores, late)).ordering).toEqual(stored?.msg.ordering);
        expect(sent.filter((frame) => frame.id.msgId === late.id.msgId).map((frame) => frame.ordering)).toEqual([
            stored?.msg.ordering
        ]);
        expect(await readSentPositions(stores, stored!.msg, ['b', 'c'])).toEqual({ b: 2, c: 2 });
    });
});

describe('a latest-wins replacement of a frame whose send waits for its carrier', () => {
    it('conflicts while a carrier holds the replaced send, and once its lease is reclaimed ends it and names its member past it', async () => {
        const stores = createDefaultOutboundTestStores();
        const waiting = await admitWaitingReplacedFrame(stores);
        await writeSendStatus(stores, waiting, EntityStatus.RESERVED);

        const leased = await readReplacement(stores);

        expect(leased.endedSends.map((send) => send.observed.status)).toEqual([EntityStatus.RESERVED]);
        expect(await stores.admissionStore.commitBundle(leased)).toBe('conflict');
        expect((await readSend(stores, waiting)).status).toBe(EntityStatus.RESERVED);
        await writeSendStatus(stores, waiting, EntityStatus.RETRY);

        const retried = await readReplacement(stores);

        expect(await stores.admissionStore.commitBundle(retried)).toBe('committed');
        expect((await readSend(stores, waiting)).status).toBe(EntityStatus.COMPLETED);
        expect((await stores.admissionStore.readSentMessage('seq-3'))?.msg.ordering?.priorSeqByRecipient).toEqual({ b: 1 });
        expect(await readSentPositions(stores, createFeedFrame('seq-3', 3, ['b']), ['b'])).toEqual({ b: 3 });
    });

    it('never names a member past a replaced frame its carrier finished, nor past the delivered frame before it', async () => {
        const stores = createDefaultOutboundTestStores();
        const waiting = await admitWaitingReplacedFrame(stores);
        await writeSendStatus(stores, waiting, EntityStatus.RESERVED);
        const leased = await readReplacement(stores);
        expect(await stores.admissionStore.commitBundle(leased)).toBe('conflict');
        const transported = await writeSendStatus(stores, waiting, EntityStatus.COMPLETED);

        const retried = await readReplacement(stores);

        expect(retried.endedSends).toEqual([]);
        expect(await stores.admissionStore.commitBundle(retried)).toBe('committed');
        expect(await readSend(stores, waiting)).toEqual(transported);
        expect((await stores.admissionStore.readSentMessage('seq-3'))?.msg.ordering?.priorSeqByRecipient).toEqual({});
        expect((await stores.admissionStore.readSentMessage('seq-2'))?.msg.ordering?.priorSeqByRecipient).toEqual({});
    });

    it('reads the replaced send once to admit the replacement, and its commit reads it once and writes it once', async () => {
        const stores = createDefaultOutboundTestStores();
        const waiting = await admitWaitingReplacedFrame(stores);
        const sendKey = toKeyAsString(toALOutboundWorkKey(NAMESPACE, waiting));
        const reads = countWorkReads(stores, sendKey);

        const bundle = await readReplacement(stores);

        expect(reads).toEqual({ reads: 1, writes: 0 });
        const commit = countCommitWork(stores, sendKey);
        expect(await stores.admissionStore.commitBundle(bundle)).toBe('committed');
        expect(commit).toEqual({ reads: 1, writes: 1 });
    });
});

describe('a latest-wins replacement of a frame whose lost commit a replay admitted', () => {
    it('names the member whose copy of the replayed frame waits past it, as a first admission does', async () => {
        const stores = createDefaultOutboundTestStores();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: STAR_PLANNER,
            sendPreparedMessage: async (prepared, _phase, lifecycle) =>
                lifecycle.canonicalMessage.id.msgId === 'seq-2' && prepared.peer === 'b'
                    ? { status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 }
                    : { status: 'sent', submissionAttempted: true }
        });
        await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));
        await runOutboundWorkTask(runtime);
        await waitForOutboundWorkDrained(stores);
        loseOutboundCommitAttempts(stores.admissionStore);
        expect((await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b', 'c']))).verdict.kind).toBe('pending');
        vi.restoreAllMocks();
        await runOutboundWorkTask(runtime);
        const sends = (await stores.admissionStore.readStoredMessage('seq-2'))!.sendEffectIds;
        await vi.waitFor(async () => {
            const statuses = await Promise.all(sends.map(async (effectId) => (await readSend(stores, effectId)).status));
            expect([...statuses].sort()).toEqual([EntityStatus.COMPLETED, EntityStatus.RETRY].sort());
        });

        const replacement = await runtime.enqueueIfAbsent(createFeedFrame('seq-3', 3, ['b', 'c']));

        expect(replacement.message.ordering?.priorSeqByRecipient).toEqual({ b: 1 });
    });

    it('keeps the place of the member that got the replayed frame, so a later replacement names it that frame', async () => {
        const stores = createDefaultOutboundTestStores();
        const waitingSends: Readonly<Record<string, string>> = { 'seq-2': 'b', 'seq-3': 'c' };
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: STAR_PLANNER,
            sendPreparedMessage: async (prepared, _phase, lifecycle) =>
                waitingSends[lifecycle.canonicalMessage.id.msgId] === prepared.peer
                    ? { status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 }
                    : { status: 'sent', submissionAttempted: true }
        });
        await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));
        await runOutboundWorkTask(runtime);
        await waitForOutboundWorkDrained(stores);
        loseOutboundCommitAttempts(stores.admissionStore);
        expect((await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b', 'c']))).verdict.kind).toBe('pending');
        vi.restoreAllMocks();
        await runOutboundWorkTask(runtime);
        await waitForOneSendWaiting(stores, 'seq-2');
        await runtime.enqueueIfAbsent(createFeedFrame('seq-3', 3, ['b', 'c']));
        await runOutboundWorkTask(runtime);
        await waitForOneSendWaiting(stores, 'seq-3');

        const replacement = await runtime.enqueueIfAbsent(createFeedFrame('seq-4', 4, ['b', 'c']));

        expect(replacement.message.ordering?.priorSeqByRecipient).toMatchObject({ c: 2 });
        expect(observeAtPosition(replacement.message, 'c', 2).observation).toMatchObject({
            status: 'omitted',
            missingRanges: []
        });
    });
});

describe('a latest-wins replacement admitted while a carrier sends the frame it replaces', () => {
    it('keeps the replacement while the send is held, then commits and sends it once the send settles', async () => {
        const stores = createDefaultOutboundTestStores();
        const held = Promise.withResolvers<void>();
        const sending = Promise.withResolvers<void>();
        const sent: ALMessage[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: LATEST_WINS_PLANNER,
            sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
                if (lifecycle.canonicalMessage.id.msgId === 'seq-2') {
                    sending.resolve();
                    await held.promise;
                }
                sent.push(lifecycle.canonicalMessage);
                return { status: 'sent', submissionAttempted: true };
            }
        });
        await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b']));
        await runOutboundWorkTask(runtime);
        await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b']));
        const carrier = runOutboundWorkTask(runtime);
        await sending.promise;
        const [effectId] = (await stores.admissionStore.readStoredMessage('seq-2'))!.sendEffectIds;
        expect((await readSend(stores, effectId!)).status).toBe(EntityStatus.RESERVED);

        const kept = await runtime.enqueueIfAbsent(createFeedFrame('seq-3', 3, ['b']));

        expect(kept.verdict.kind).toBe('pending');
        expect(await stores.admissionStore.readSentMessage('seq-3')).toBeUndefined();
        held.resolve();
        await carrier;
        await runOutboundWorkTask(runtime);
        await waitForOutboundWorkDrained(stores);
        expect((await readSend(stores, effectId!)).status).toBe(EntityStatus.COMPLETED);
        // The carrier sent sequence 2, so `b` keeps its place there: the replacement names no prior past it.
        expect(sent.map((frame) => [frame.id.msgId, frame.ordering?.priorSeqByRecipient])).toEqual([
            ['seq-1', {}],
            ['seq-2', {}],
            ['seq-3', {}]
        ]);
        expect(await readSentPositions(stores, createFeedFrame('seq-3', 3, ['b']), ['b'])).toEqual({ b: 3 });
    });
});

describe('the signing of an admitted frame', () => {
    it('signs a first admission once, after its read stamped the record, and stores and sends that envelope', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime, sent, signed } = createRecordingRuntime(stores, signWithTestProof);

        const admitted = await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b', 'c']));
        await runOutboundWorkTask(runtime);

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(signed).toHaveLength(1);
        expect(signed[0]!.ordering).toEqual({ orderingKey: 'feed', epoch: 1, seq: 1, priorSeqByRecipient: {} });
        expect(signed[0]!.proof).toBeUndefined();
        expect(admitted.message).toEqual({ ...signed[0], proof: PROOF });
        expect((await stores.admissionStore.readSentMessage(admitted.message.id.msgId))?.msg).toEqual(admitted.message);
        expect(sent).toEqual([admitted.message]);
    });

    it('drops a frame its signer refuses as unsupported, storing, recording and sending nothing', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime, sent } = createRecordingRuntime(stores, async () => Either.ofLeft('sign-failed: the key is gone'));
        const frame = createFeedFrame('refused', 1, ['b', 'c']);

        const refused = await runtime.enqueueIfAbsent(frame);
        await runOutboundWorkTask(runtime);

        expect(refused.verdict).toEqual({ kind: 'refused', reason: 'unsupported', detail: 'sign-failed: the key is gone' });
        expect(refused.message).toEqual(frame);
        expect(refused.entries).toEqual([]);
        expect(await stores.admissionStore.readSentMessage(frame.id.msgId)).toBeUndefined();
        expect(await readSentPositions(stores, { ...frame, ordering: { ...frame.ordering, seq: 1 } }, ['b', 'c'])).toEqual({
            b: 0,
            c: 0
        });
        expect(sent).toEqual([]);
    });
});

function createRecordingRuntime(stores: OutboundTestStores, signAdmittedMessage?: SignAdmittedMessage): RecordingRuntime {
    const sent: ALMessage[] = [];
    const signed: ALMessage[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: RECORDING_PLANNER,
        signAdmittedMessage: signAdmittedMessage === undefined ? undefined : async (msg) => {
            signed.push(msg);
            return await signAdmittedMessage(msg);
        },
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            sent.push(lifecycle.canonicalMessage);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return { runtime, sent, signed };
}

async function signWithTestProof(msg: ALMessage): Promise<Either<string, ALMessage>> {
    return Either.ofRight({ ...msg, proof: PROOF });
}

/**
 * A signer whose every signature differs, so an envelope signed twice carries two proofs. It returns a frame already
 * signed as it is, as the carrier's does: the runtime asks it at every dispatch that plans a send (D756).
 */
function createCountingSigner(): SignAdmittedMessage {
    const signatures = ['Q', 'g', 'w', 'A', 'E', 'I'];
    let signed = 0;
    return async (msg) => {
        if (msg.proof !== undefined) {
            return Either.ofRight(msg);
        }
        const signature = signatures[signed % signatures.length]!.repeat(86);
        signed += 1;
        return Either.ofRight({ ...msg, proof: { ...PROOF, signature } });
    };
}

/** A frame of the `feed` track, frozen to `recipientPeerIds` of the room. */
function createFeedFrame(msgId: string, seq: number, recipientPeerIds: readonly string[]): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.feed', resourceId: msgId, contextId: ROOM.groupId },
            groupRef: ROOM,
            typeId: 'room.feed.v1',
            resource: { msgId },
            options: { ttlMs: 60_000, traceId: `trace-${msgId}` }
        }
    );
    return {
        ...message,
        id: { ...message.id, msgId },
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds, snapshotVersion: 1 },
        ordering: { orderingKey: 'feed', epoch: 1, seq }
    };
}

async function readSentPositions(
    stores: OutboundTestStores,
    frame: ALMessage,
    recipientPeerIds: readonly string[]
): Promise<Readonly<Record<string, number>>> {
    const trackKey = toALOrderingTrackKey(frame)!;
    const positions = await Promise.all(recipientPeerIds.map(async (recipientPeerId) => {
        const row = await stores.backend.read(
            toALOutboundSentPositionKey(NAMESPACE, trackKey, recipientPeerId),
            decodeALOutboundTrackPositionRow
        );
        return [recipientPeerId, row?.seq ?? 0] as const;
    }));
    return Object.fromEntries(positions);
}

async function readCanonicalMessage(stores: OutboundTestStores, message: ALMessage): Promise<ALMessage> {
    const entry = await stores.workQueue.getItem(toALOutboundCanonicalKey(stores.admissionStore.canonicalScope, message));
    if (entry === undefined) {
        throw new Error(`Expected a canonical row for ${message.id.msgId}`);
    }
    return decodePersistedALMessage(entry.resource);
}

/**
 * Sequence 1 of the latest-wins track, sent to `b`, and sequence 2 replacing it, whose one send the carrier refused
 * under back pressure, so it waits to retry. Returns that send's effect id.
 */
async function admitWaitingReplacedFrame(stores: OutboundTestStores): Promise<string> {
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: LATEST_WINS_PLANNER,
        sendPreparedMessage: async (_prepared, _phase, lifecycle) =>
            lifecycle.canonicalMessage.id.msgId === 'seq-1'
                ? { status: 'sent', submissionAttempted: true }
                : { status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 }
    });
    await runtime.enqueueIfAbsent(createFeedFrame('seq-1', 1, ['b']));
    await runOutboundWorkTask(runtime);
    await waitForOutboundWorkDrained(stores);
    await runtime.enqueueIfAbsent(createFeedFrame('seq-2', 2, ['b']));
    const [effectId, ...others] = (await stores.admissionStore.readStoredMessage('seq-2'))!.sendEffectIds;
    expect(others).toEqual([]);
    await vi.waitFor(async () => expect((await readSend(stores, effectId!)).status).toBe(EntityStatus.RETRY));
    return effectId!;
}

/** The commit bundle of sequence 3 as the admission reads it, replacing sequence 2. */
async function readReplacement(stores: OutboundTestStores): Promise<ALOutboundCommitBundle<OutboundTestPayload>> {
    return await readOutboundTestAdmission({
        store: stores.admissionStore,
        message: createFeedFrame('seq-3', 3, ['b']),
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: LATEST_WINS_PLANNER
    });
}

/** Waits until the carrier finished one of `msgId`'s two sends and the other waits to retry. */
async function waitForOneSendWaiting(stores: OutboundTestStores, msgId: string): Promise<void> {
    const sends = (await stores.admissionStore.readStoredMessage(msgId))!.sendEffectIds;
    await vi.waitFor(async () => {
        const statuses = await Promise.all(sends.map(async (effectId) => (await readSend(stores, effectId)).status));
        expect([...statuses].sort()).toEqual([EntityStatus.COMPLETED, EntityStatus.RETRY].sort());
    });
}

/** How `recipientPeerId`, holding the track through `lastContiguousSeq`, orders the copy. */
function observeAtPosition(message: ALMessage, recipientPeerId: string, lastContiguousSeq: number): ALOrderingAcceptance {
    const nowMs = Date.now();
    const record: ALSessionConversation = {
        lastContiguousSeq,
        bufferedSeqs: [],
        updatedAtMs: nowMs,
        gaps: [],
        orderingKey: 'conversation',
        senderId: 'sender',
        epoch: 0,
        arrived: [],
        notices: []
    };
    return computeALOrderingObservation({
        msg: message,
        snapshot: record,
        nowMs,
        trackTtlMs: 60_000,
        apply: false,
        role: 'recipient',
        observer: 'addressed',
        selfPeerId: recipientPeerId,
        bufferedPriorSeqs: {},
        liveHeldWaitedSeqs: {},
        sessionCopy: { completedThrough: 0, brokenThrough: null, stored: false, expiresAtMs: Number.MAX_SAFE_INTEGER, carrier: 'ws' },
        evictedTrack: false,
        latestWins: true,
        repairsGaps: true
    });
}

async function readSend(stores: OutboundTestStores, effectId: string): Promise<ResourceEntry> {
    const entry = await stores.workQueue.getItem(toALOutboundWorkKey(NAMESPACE, effectId));
    if (entry === undefined) {
        throw new Error(`Expected the send row ${effectId}`);
    }
    return entry;
}

/** Moves the send as its carrier would: leased under a claim, back to retry once the lease is reclaimed, or finished. */
async function writeSendStatus(stores: OutboundTestStores, effectId: string, status: EntityStatus): Promise<ResourceEntry> {
    const entry = await readSend(stores, effectId);
    const moved = { ...entry, status, dequeueAudit: { ...entry.dequeueAudit, attempts: entry.dequeueAudit.attempts + 1 } };
    await stores.workQueue.setItem(entry.key, moved, { expireAtTimestamp: entry.audit.expiryTs.epochMilliseconds });
    return await readSend(stores, effectId);
}

/** How many times the admission reads that follow read the work row `key`. */
function countWorkReads(stores: OutboundTestStores, key: string): WorkCounts {
    const counts = { reads: 0, writes: 0 };
    const readWithin = stores.backend.readWithin.bind(stores.backend);
    vi.spyOn(stores.backend, 'readWithin').mockImplementation(async (read) =>
        await readWithin(async (session) => await read(withCountedWork(session, key, counts)))
    );
    return counts;
}

/** How many times the next commit reads and writes the work row `key` inside its write. */
function countCommitWork(stores: OutboundTestStores, key: string): WorkCounts {
    const counts = { reads: 0, writes: 0 };
    const write = stores.backend.write.bind(stores.backend);
    vi.spyOn(stores.backend, 'write').mockImplementationOnce(async (body, executionExpiresAtMs) =>
        await write(async (tx) => await body(withCountedWork(tx as ALAdmissionWorkWriteContext, key, counts)), executionExpiresAtMs)
    );
    return counts;
}

interface WorkCounts {
    reads: number;
    writes: number;
}

/** `session`, counting in `counts` each read and each write of the work row `key` through it. */
function withCountedWork<T extends ALAdmissionReadSession>(session: T, key: string, counts: WorkCounts): T {
    return new Proxy(session, {
        get(target, property, receiver) {
            if (property === 'readWork') {
                return async (workKey: Key) => {
                    counts.reads += toKeyAsString(workKey) === key ? 1 : 0;
                    return await target.readWork(workKey);
                };
            }
            if (property === 'writeWork' && isWorkWriteContext(target)) {
                return (entry: ResourceEntry) => {
                    counts.writes += toKeyAsString(entry.key) === key ? 1 : 0;
                    target.writeWork(entry);
                };
            }
            return Reflect.get(target, property, receiver);
        }
    });
}

function isWorkWriteContext(session: ALAdmissionReadSession): session is ALAdmissionWorkWriteContext {
    return 'writeWork' in session;
}
