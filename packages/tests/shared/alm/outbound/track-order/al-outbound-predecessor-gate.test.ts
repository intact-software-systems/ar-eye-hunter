import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type {
    ALOutboundEffectSnapshot,
    ALOutboundPlanner,
    ALOutboundRepairHint
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundMintingPlan } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import { ALOutboundDispatchAdmission } from '@shared/alm/outbound/al-outbound-dispatch-admission.ts';
import {
    AL_SUBMISSION_NOT_READY_RETRY_MS,
    type ALOutboundPreparedSendResult
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundRepairDispatchInput } from '@shared/alm/outbound/al-outbound-repair-retransmission.ts';
import { AL_OUTBOUND_WORK_PAGE_SIZE, toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { ALOutboundBatchExpedite } from '@shared/alm/outbound/batch-expedite/al-outbound-batch-expedite.ts';
import {
    toALOutboundRepairGapAttemptIdentity,
    toALOutboundRepairRequesterKey
} from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { ALOutboundPredecessorGate } from '@shared/alm/outbound/track-order/al-outbound-predecessor-gate.ts';
import { EntityStatus, isKeysEqual, type Key } from '@shared/queuebox/ResourceEntry.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    OUTBOUND_TEST_SEND_PLANNER,
    runOutboundWorkTask,
    type OutboundTestStores
} from '../../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../outbound-test-payload.ts';

const SESSION_ID = 'session-a';
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const NAMESPACE = 'outbound-test';
const TTL_MS = 60_000;
const NOT_READY: ALOutboundPreparedSendResult = {
    status: 'not-ready',
    submissionAttempted: true,
    reason: 'RTC frame dropped',
    retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS
};
/** A carrier failure: the send's attempt is charged, and it backs off by the work queue's first retry delay. */
const FAILED: ALOutboundPreparedSendResult = { status: 'failed', submissionAttempted: true, reason: 'carrier failed' };
/** `DEFAULT_RESOURCE_INBOX_RETRY_POLICY`'s delay after a first attempt, which its jitter cannot round away. */
const FAILED_RETRY_MS = 1;
/** A carrier that stays not ready past every other step of the test: its send is due again only at its deadline. */
const NOT_READY_FOR_LONG: ALOutboundPreparedSendResult = { ...NOT_READY, retryAfterMs: TTL_MS };

/** A browser session's own durable sends: the minting plan at a first admission, the stored policy on every later plan. */
const SESSION_MINTING_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) =>
    toALOutboundMintingPlan(
        OUTBOUND_TEST_SEND_PLANNER(msg, authority),
        authority === undefined ? 'admission' : 'replan',
        SESSION_ID
    );

/** The same session's sends on a latest-wins slot: each one replaces the one before it. */
const LATEST_WINS_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => ({
    ...SESSION_MINTING_PLANNER(msg, authority),
    supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'chat-slot' }
});

/** Each send's one copy serves the recipient its name ends with: `m-1@b` serves `b` alone. */
const ADDRESSED_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => {
    const { name } = JSON.parse(msg.payload.resource) as { name: string; };
    const peer = name.split('@')[1]!;
    return { ...SESSION_MINTING_PLANNER(msg, authority), preparedMessages: [{ peer }], servedRecipientPeerIds: [[peer]] };
};

/** Each send has two copies, one to `b` and one to `c`. */
const TWO_COPY_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => ({
    ...SESSION_MINTING_PLANNER(msg, authority),
    preparedMessages: [{ peer: 'b' }, { peer: 'c' }],
    servedRecipientPeerIds: [['b'], ['c']]
});

/** The carrier's answers by send name: each one's queued answers first, then `sent`; every call is recorded in order. */
interface ScriptedCarrier {
    readonly answers: Map<string, ALOutboundPreparedSendResult[]>;
    /** Each call's send name, with `:repair` for a repair copy. */
    readonly calls: string[];
    readonly sent: string[];
}

interface GateHarness {
    readonly carrier: ScriptedCarrier;
    readonly stores: OutboundTestStores;
    readonly runtime: ReturnType<typeof createDefaultOutboundTestRuntime>;
    /** Each admitted send by its name. */
    readonly admitted: Map<string, ALMessage>;
}

interface TrackSendOptions {
    readonly orderingKey?: string;
    readonly ttlMs?: number;
}

afterEach(() => {
    vi.useRealTimers();
});

describe('the predecessor gate on an ordered track\'s first sends', () => {
    it('holds a first send while its predecessor\'s first send is pending, then sends both lowest sequence first', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY]);
        await admitTrackSends(harness, ['m-1', 'm-2']);

        await runOutboundWorkTask(harness.runtime);
        expect(harness.carrier.calls).toEqual(['m-1']);

        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
        await runOutboundWorkTask(harness.runtime);
        expect(harness.carrier.sent).toEqual(['m-1', 'm-2']);
    });

    it('holds a send behind a due predecessor the batch did not select, naming nothing; the next two selections send both', async () => {
        const harness = createGateHarness();
        // A page of rows due after `m-2` and before `m-1`: the selection that takes `m-2` takes them, never `m-1`.
        const unordered = Array.from({ length: AL_OUTBOUND_WORK_PAGE_SIZE - 1 }, (_, index) => `u-${index + 1}`);
        harness.carrier.answers.set('m-1', [{ ...NOT_READY, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS + 2 }]);
        unordered.forEach((name) => harness.carrier.answers.set(name, [{ ...NOT_READY, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS + 1 }]));
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await admitTrackSends(harness, unordered, { orderingKey: undefined });
        await runUntilNothingDue(harness);
        const heldCalls = harness.carrier.calls.length;
        expect(await readFirstSendAttempts(harness, 'm-2')).toBe(0);

        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS + 2);
        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.calls.slice(heldCalls)).toEqual(unordered);
        expect(await readFirstSendAttempts(harness, 'm-2')).toBe(0);
        // The next selection takes the predecessor alone. Its completion names `m-2`, but as the batch's last ordinary
        // claim it opens no place (D1125, provisional), so `m-2` goes at its own due time, one selection later.
        await runOutboundWorkTask(harness.runtime);
        expect(harness.carrier.sent).toEqual([...unordered, 'm-1']);
        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
        await runOutboundWorkTask(harness.runtime);
        expect(harness.carrier.sent).toEqual([...unordered, 'm-1', 'm-2']);
    });

    it('names the successor\'s pending first send to the batch once a first send completes, ahead of the remaining claims', async () => {
        const harness = createGateHarness();
        // Due before `m-2` and after `m-1`: the selection that takes `m-1` takes them, never `m-2`. `m-1` fails once
        // first, so `m-2`, held behind a send that backs off, is due a not-ready retry delay later, not just after it.
        const unordered = Array.from({ length: AL_OUTBOUND_WORK_PAGE_SIZE - 1 }, (_, index) => `u-${index + 1}`);
        harness.carrier.answers.set('m-1', [FAILED, { ...NOT_READY, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS - 10 }]);
        unordered.forEach((name) => harness.carrier.answers.set(name, [{ ...NOT_READY, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS - 5 }]));
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await admitTrackSends(harness, unordered, { orderingKey: undefined });
        await runUntilNothingDue(harness);
        vi.setSystemTime(Date.now() + FAILED_RETRY_MS);
        await runUntilNothingDue(harness);
        const heldCalls = harness.carrier.calls.length;

        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS - FAILED_RETRY_MS);
        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.calls.slice(heldCalls)).toEqual(['m-1', 'm-2', ...unordered]);
    });

    it('names nothing for a held send\'s predecessor, due or not: the predecessor\'s completion names the held send', async () => {
        const harness = createGateHarness();
        const retryAfterMs = 200;
        harness.carrier.answers.set('m-1', [{ ...NOT_READY, retryAfterMs }]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await runUntilNothingDue(harness);
        const { gate, named } = createNamingGate(harness);
        const held = toPreparedSend(await readFirstSendSnapshot(harness, 'm-2'));

        expect(await gate.readHold(held, held.payload)).toEqual({ status: 'not-ready', readyAtMs: Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS });
        vi.setSystemTime(Date.now() + retryAfterMs);
        expect(await gate.readHold(held, held.payload)).toMatchObject({ status: 'not-ready' });
        expect(named).toEqual([]);
    });

    it('holds a send until just after its not-ready predecessor is due again, so the queue meets the track in order', async () => {
        const harness = createGateHarness();
        const retryAfterMs = AL_SUBMISSION_NOT_READY_RETRY_MS / 2;
        harness.carrier.answers.set('m-1', [{ ...NOT_READY, retryAfterMs }]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        const heldAtMs = Date.now();
        await runUntilNothingDue(harness);
        const { gate } = createNamingGate(harness);
        const held = toPreparedSend(await readFirstSendSnapshot(harness, 'm-2'));

        expect((await readFirstSendSnapshot(harness, 'm-1')).retryAtMs).toBe(heldAtMs + retryAfterMs);
        expect(held.retryAtMs).toBe(heldAtMs + retryAfterMs + 1);
        expect(await gate.readHold(held, held.payload)).toEqual({ status: 'not-ready', readyAtMs: heldAtMs + retryAfterMs + 1 });
    });

    it('attempts a first send at once when its predecessor\'s first send settled in an earlier batch', async () => {
        const harness = createGateHarness();
        await admitTrackSends(harness, ['m-1']);
        await runOutboundWorkTask(harness.runtime);
        await admitTrackSends(harness, ['m-2']);

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.sent).toEqual(['m-1', 'm-2']);
    });

    it('attempts a first send in the batch whose earlier claim completed its predecessor, which still reads reserved', async () => {
        const harness = createGateHarness();
        await admitTrackSends(harness, ['m-1', 'm-2', 'm-3']);

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.sent).toEqual(['m-1', 'm-2', 'm-3']);
    });

    it('attempts a first send whose predecessor\'s first send expired unsent', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1'], { ttlMs: 100 });
        await admitTrackSends(harness, ['m-2']);
        await runOutboundWorkTask(harness.runtime);
        vi.setSystemTime(Date.now() + 100);

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it('attempts a first send whose predecessor a latest-wins admission superseded while its send waited', async () => {
        const harness = createGateHarness(LATEST_WINS_PLANNER);
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1']);
        await runOutboundWorkTask(harness.runtime);
        await admitTrackSends(harness, ['m-2']);

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it('attempts a first send whose predecessor was cancelled while its send waited', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await runOutboundWorkTask(harness.runtime);
        const cancelled = harness.admitted.get('m-1')!;
        expect(harness.runtime.cancel(cancelled.id.msgId, cancelled.id.traceId)).toBe('cancelled');
        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it('attempts a first send whose track holds no row for the sequence below it', async () => {
        const harness = createGateHarness(OUTBOUND_TEST_SEND_PLANNER);
        const second = createTrackSend('m-2', {});
        await admitMessage(harness, 'm-2', { ...second, ordering: { orderingKey: 'chat', epoch: 0, seq: 2 } });
        expect(await harness.stores.admissionStore.readOrderingPredecessor(toALOrderingTrackKey(second)!, 1))
            .toBeUndefined();

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it('attempts a first send whose predecessor\'s pending first send serves none of its recipients', async () => {
        const harness = createGateHarness(ADDRESSED_PLANNER);
        harness.carrier.answers.set('m-1@b', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1@b', 'm-2@c']);

        await runUntilNothingDue(harness);

        expect(harness.carrier.sent).toEqual(['m-2@c']);
    });

    it('holds a first send to a recipient whose own nearest lower send is pending, past a predecessor that serves another', async () => {
        const harness = createGateHarness(ADDRESSED_PLANNER);
        harness.carrier.answers.set('m-1@b', [NOT_READY]);
        await admitTrackSends(harness, ['m-1@b', 'm-2@c', 'm-3@b']);

        await runUntilNothingDue(harness);
        expect(harness.carrier.sent).toEqual(['m-2@c']);

        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
        await runUntilNothingDue(harness);
        expect(harness.carrier.sent).toEqual(['m-2@c', 'm-1@b', 'm-3@b']);
    });

    it('runs a held send again no sooner than a not-ready carrier runs its predecessor: one hold per retry delay', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', Array.from({ length: 100 }, () => NOT_READY));
        await admitTrackSends(harness, ['m-1', 'm-2']);
        const predecessorReads = vi.spyOn(harness.stores.admissionStore, 'readOrderingPredecessor');
        const readHolds = () => predecessorReads.mock.calls.filter(([, seq]) => seq === 1).length;

        for (let batch = 0; batch < 5; batch += 1) {
            await runOutboundWorkTask(harness.runtime);
        }
        expect({ holds: readHolds(), carrierCalls: harness.carrier.calls.length }).toEqual({ holds: 1, carrierCalls: 1 });

        const steps = 1_000 / AL_SUBMISSION_NOT_READY_RETRY_MS;
        for (let step = 0; step < steps; step += 1) {
            vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
            await runOutboundWorkTask(harness.runtime);
            await runOutboundWorkTask(harness.runtime);
        }
        expect({ holds: readHolds(), carrierCalls: harness.carrier.calls.length })
            .toEqual({ holds: steps + 1, carrierCalls: steps + 1 });
        expect(new Set(harness.carrier.calls)).toEqual(new Set(['m-1']));
    });

    it('sends a repair of a held message while its predecessor\'s first send is pending', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await runOutboundWorkTask(harness.runtime);
        await commitRepair(harness, 'm-2');

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.calls).toEqual(['m-1', 'm-2:repair']);
    });

    it.each([
        ['a transient store failure', () => new Error('store unavailable')],
        ['a corrupt successor row', () => new ALAdmissionCorruptionError('successor', new TypeError('unreadable'))]
    ])('leaves a first send completed, sent once, when naming its successor meets %s', async (_case, toFailure) => {
        const harness = createGateHarness();
        await admitTrackSends(harness, ['m-1']);
        const reads = harness.stores.admissionStore;
        const readPredecessor = reads.readOrderingPredecessor.bind(reads);
        vi.spyOn(reads, 'readOrderingPredecessor').mockImplementation(async (trackKey, seq) => {
            if (seq === 2) {
                throw toFailure();
            }
            return await readPredecessor(trackKey, seq);
        });

        await runUntilNothingDue(harness);
        vi.setSystemTime(Date.now() + TTL_MS / 2);
        await runUntilNothingDue(harness);

        expect(harness.carrier.calls).toEqual(['m-1']);
        expect((await readFirstSendSnapshot(harness, 'm-1')).entry.status).toBe(EntityStatus.COMPLETED);
    });

    it('attempts a first send whose settled predecessor\'s canonical message is already gone', async () => {
        const harness = createGateHarness();
        await admitTrackSends(harness, ['m-1']);
        await runOutboundWorkTask(harness.runtime);
        const settled = await readFirstSendSnapshot(harness, 'm-1');
        failWorkSnapshotReads(harness, settled.entry.key);
        await admitTrackSends(harness, ['m-2']);

        await runUntilNothingDue(harness);

        expect(harness.carrier.sent).toEqual(['m-1', 'm-2']);
    });

    it('attempts a first send when its pending predecessor\'s row cannot be read: another message\'s row holds nothing', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1']);
        await runUntilNothingDue(harness);
        failWorkSnapshotReads(harness, (await readFirstSendSnapshot(harness, 'm-1')).entry.key);
        await admitTrackSends(harness, ['m-2']);

        await runUntilNothingDue(harness);

        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it('sends no first send ahead of a pending predecessor whose row a transient store failure leaves unread', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1']);
        await runUntilNothingDue(harness);
        const unread = (await readFirstSendSnapshot(harness, 'm-1')).entry.key;
        const reads = harness.stores.admissionStore;
        const readWork = reads.readWork.bind(reads);
        vi.spyOn(reads, 'readWork').mockImplementation(async (key) => {
            if (isKeysEqual(key, unread)) {
                throw new Error('store unavailable');
            }
            return await readWork(key);
        });
        await admitTrackSends(harness, ['m-2']);

        await runUntilNothingDue(harness);

        expect(harness.carrier.sent).toEqual([]);
    });

    it('attempts a first send whose pending predecessor\'s receipt is already complete: that send completes unsent', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1']);
        await runUntilNothingDue(harness);
        const predecessorMsgId = harness.admitted.get('m-1')!.id.msgId;
        const reads = harness.stores.admissionStore;
        const readGuards = reads.readSendGuards.bind(reads);
        vi.spyOn(reads, 'readSendGuards').mockImplementation(async (message, send) => {
            const guards = await readGuards(message, send);
            return message.id.msgId === predecessorMsgId && guards.kind === 'current'
                ? {
                    ...guards,
                    receiptState: {
                        ...guards.receiptState!,
                        expectedPeerIds: ['receiver'],
                        ackedPeerIds: ['receiver'],
                        outsideAudiencePeerIds: [],
                        refusedPeers: []
                    }
                }
                : guards;
        });
        await admitTrackSends(harness, ['m-2']);

        await runUntilNothingDue(harness);

        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it.each([
        { others: AL_OUTBOUND_WORK_PAGE_SIZE - 1, held: true },
        { others: AL_OUTBOUND_WORK_PAGE_SIZE, held: false }
    ])(
        'walks at most a page of lower sequences: behind $others sends to another recipient, held: $held',
        async ({ others, held }) => {
            const harness = createGateHarness(ADDRESSED_PLANNER);
            harness.carrier.answers.set('m-1@b', [NOT_READY_FOR_LONG]);
            const otherNames = Array.from({ length: others }, (_, index) => `m-${index + 2}@c`);
            await admitTrackSends(harness, ['m-1@b', ...otherNames]);
            await runUntilNothingDue(harness);
            const predecessorReads = vi.spyOn(harness.stores.admissionStore, 'readOrderingPredecessor');
            await admitTrackSends(harness, ['m-last@b']);

            await runUntilNothingDue(harness);

            const lastSeq = others + 2;
            const walked = predecessorReads.mock.calls.map(([, seq]) => seq).filter((seq) => seq < lastSeq);
            expect(walked).toEqual(Array.from({ length: AL_OUTBOUND_WORK_PAGE_SIZE }, (_, index) => lastSeq - 1 - index));
            expect(harness.carrier.sent.includes('m-last@b')).toBe(!held);
        }
    );

    it('holds no unordered send', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('u-1', [NOT_READY]);
        await admitTrackSends(harness, ['u-1', 'u-2'], { orderingKey: undefined });

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.calls).toEqual(['u-1', 'u-2']);
    });
});

function createGateHarness(planner = SESSION_MINTING_PLANNER): GateHarness {
    vi.useFakeTimers();
    const carrier: ScriptedCarrier = { answers: new Map(), calls: [], sent: [] };
    const admitted = new Map<string, ALMessage>();
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: planner,
        sendPreparedMessage: async (prepared, _phase, lifecycle): Promise<ALOutboundPreparedSendResult> => {
            const name = [...admitted].find(([, msg]) => msg.id.msgId === lifecycle.canonicalMessage.id.msgId)?.[0];
            if (prepared['kind'] === 'repair') {
                carrier.calls.push(`${name}:repair`);
                return { status: 'sent', submissionAttempted: true };
            }
            carrier.calls.push(name ?? 'unadmitted');
            const answer = carrier.answers.get(name ?? '')?.shift() ?? { status: 'sent', submissionAttempted: true };
            if (answer.status === 'sent') {
                carrier.sent.push(name ?? 'unadmitted');
            }
            return answer;
        }
    });
    return { carrier, stores, runtime, admitted };
}

async function admitTrackSends(
    harness: GateHarness,
    names: readonly string[],
    options: TrackSendOptions = {}
): Promise<void> {
    for (const name of names) {
        await admitMessage(harness, name, createTrackSend(name, { orderingKey: 'chat', ...options }));
    }
}

async function admitMessage(harness: GateHarness, name: string, message: ALMessage): Promise<void> {
    const admitted = await harness.runtime.enqueueIfAbsent(message);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    harness.admitted.set(name, admitted.message);
}

function createTrackSend(name: string, options: TrackSendOptions): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: newALRoute('room.chat', ROOM.groupId, name),
        groupRef: ROOM,
        typeId: 'room.chat.v1',
        resource: { name },
        options: { ttlMs: options.ttlMs ?? TTL_MS, orderingKey: options.orderingKey }
    });
}

/** Runs batches at the current instant until one claims nothing: an admission's own wake may already have run some. */
async function runUntilNothingDue(harness: GateHarness): Promise<void> {
    for (let calls = -1; calls !== harness.carrier.calls.length;) {
        calls = harness.carrier.calls.length;
        await runOutboundWorkTask(harness.runtime);
    }
}

/** The attempts the work row of the named message's first send has been charged. */
async function readFirstSendAttempts(harness: GateHarness, name: string): Promise<number> {
    return (await readFirstSendSnapshot(harness, name)).attempts;
}

/** The work of the named message's first send, as its claim reads it. */
async function readFirstSendSnapshot(
    harness: GateHarness,
    name: string
): Promise<ALOutboundEffectSnapshot<OutboundTestPayload>> {
    return (await readSendSnapshots(harness, name))[0]!;
}

/** The work of every send the named message's dispatches wrote, first send first. */
async function readSendSnapshots(
    harness: GateHarness,
    name: string
): Promise<readonly ALOutboundEffectSnapshot<OutboundTestPayload>[]> {
    const { admissionStore } = harness.stores;
    const stored = await admissionStore.readStoredMessage(harness.admitted.get(name)!.id.msgId);
    return await Promise.all(stored!.sendEffectIds.map(async (effectId) => {
        const entry = await admissionStore.readWork(toALOutboundWorkKey(NAMESPACE, effectId));
        return await admissionStore.readWorkSnapshot(entry!, undefined);
    }));
}

/** Every later read of the work row under `key` with its canonical message fails, as a corrupt or gone canonical row does. */
function failWorkSnapshotReads(harness: GateHarness, key: Key): void {
    const reads = harness.stores.admissionStore;
    const readWorkSnapshot = reads.readWorkSnapshot.bind(reads);
    vi.spyOn(reads, 'readWorkSnapshot').mockImplementation(async (entry, handedOffCanonical) => {
        if (isKeysEqual(entry.key, key)) {
            throw new ALAdmissionCorruptionError(JSON.stringify(key), new TypeError('canonical message gone'));
        }
        return await readWorkSnapshot(entry, handedOffCanonical);
    });
}

/** Commits a gap NACK's repair of the named message, as a repair hint's run does. */
async function commitRepair(harness: GateHarness, name: string): Promise<void> {
    const msg = harness.admitted.get(name)!;
    const hint: ALOutboundRepairHint = {
        trigger: 'nack',
        requestedByPeerId: 'receiver',
        logicalRecipientPeerId: 'receiver',
        failedPeerIds: [],
        missingRanges: [{ from: msg.ordering!.seq!, to: msg.ordering!.seq! }],
        gapRequestNumber: 1
    };
    const admission = new ALOutboundDispatchAdmission<OutboundTestPayload>({
        lane: 'durable',
        admissionStore: harness.stores.admissionStore,
        toOutboxEntry: (entryMsg) => QueueBoxUtilities.toResourceEntryFromMsg(entryMsg, 'outbox', Temporal.Now.instant()),
        decodePreparedMessage: decodeOutboundTestPayload,
        clock: { nowMs: Date.now },
        signAdmittedMessage: undefined,
        diagnostics: undefined,
        settlements: () => {}
    });
    const { committed } = await admission.commit(toALOutboundRepairDispatchInput({
        msg,
        plan: { msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ kind: 'repair' }] },
        requesterKey: toALOutboundRepairRequesterKey(hint),
        maxAttempts: 4,
        requestNumber: hint.gapRequestNumber,
        attemptIdentity: toALOutboundRepairGapAttemptIdentity(hint, toALOrderingTrackKey(msg)!, msg.ordering!.seq!),
        repairHint: undefined
    }));
    expect(committed).toBe(true);
}

// The other way round: only a first send of an ordered track that completed names anything, and only its successor's
// pending first send. Each case runs the gate itself over one store whose successor `m-2` is pending and due.
describe('the successor a completed first send names to the batch', () => {
    it('names the successor\'s pending first send once the first send completed', async () => {
        const { harness, gate, named } = await createPendingPairOnTrack();

        await gate.expediteSuccessor(...toSettled(await readFirstSendSnapshot(harness, 'm-1')), { status: 'completed' });

        expect(named).toEqual([(await readFirstSendSnapshot(harness, 'm-2')).effectId]);
    });

    it('names nothing for a first send that did not complete', async () => {
        const { harness, gate, named } = await createPendingPairOnTrack();

        await gate.expediteSuccessor(
            ...toSettled(await readFirstSendSnapshot(harness, 'm-1')),
            { status: 'not-ready', readyAtMs: Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS }
        );

        expect(named).toEqual([]);
    });

    it('names nothing for a repair that completed', async () => {
        const { harness, gate, named } = await createPendingPairOnTrack();
        await commitRepair(harness, 'm-1');
        const repair = (await readSendSnapshots(harness, 'm-1')).find((send) =>
            send.payload.kind === 'send-prepared' && send.payload.attemptIdentity !== 'initial'
        )!;

        await gate.expediteSuccessor(...toSettled(repair), { status: 'completed' });

        expect(named).toEqual([]);
    });

    it('names nothing for an unordered send that completed', async () => {
        const { harness, gate, named } = await createPendingPairOnTrack();
        await admitTrackSends(harness, ['unordered'], { orderingKey: undefined });

        await gate.expediteSuccessor(...toSettled(await readFirstSendSnapshot(harness, 'unordered')), { status: 'completed' });

        expect(named).toEqual([]);
    });

    it('names each of the successor\'s copies once a batch, however many of the first send\'s copies complete: the batch\'s one bound drops a repeat', async () => {
        const harness = createGateHarness(TWO_COPY_PLANNER);
        harness.carrier.answers.set('m-1', [NOT_READY, NOT_READY]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await runUntilNothingDue(harness);
        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
        const named: string[] = [];
        const batchExpedite = new ALOutboundBatchExpedite({
            expedite: (effectId) => named.push(effectId),
            maxHeldRows: AL_OUTBOUND_WORK_PAGE_SIZE
        });
        const gate = new ALOutboundPredecessorGate<OutboundTestPayload>({
            admissionStore: harness.stores.admissionStore,
            isEnded: () => false,
            expediteRow: (effectId, maxRuns) => batchExpedite.expediteRow(effectId, maxRuns),
            nowMs: Date.now
        });
        const successorIds = (await readSendSnapshots(harness, 'm-2')).map((send) => send.effectId);
        const completeEveryCopy = async () => {
            for (const copy of await readSendSnapshots(harness, 'm-1')) {
                await gate.expediteSuccessor(...toSettled(copy), { status: 'completed' });
            }
        };
        // Three ordinary claims: the selection's place and the first claim's take one copy each.
        batchExpedite.setSelection(3, () => false);

        await completeEveryCopy();
        batchExpedite.startClaim({ expedited: false });
        await completeEveryCopy();

        expect(named).toEqual(successorIds);
    });

    it('names no successor send that is not yet due', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('m-1', [NOT_READY]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await runUntilNothingDue(harness);
        const { gate, named } = createNamingGate(harness);

        await gate.expediteSuccessor(...toSettled(await readFirstSendSnapshot(harness, 'm-1')), { status: 'completed' });

        expect(named).toEqual([]);
    });

    it('names no successor send another claim holds reserved', async () => {
        const { harness, gate, named } = await createPendingPairOnTrack();
        const reserved = (await readFirstSendSnapshot(harness, 'm-2')).entry.key;
        const reads = harness.stores.admissionStore;
        const readWork = reads.readWork.bind(reads);
        vi.spyOn(reads, 'readWork').mockImplementation(async (key) => {
            const entry = await readWork(key);
            return entry !== undefined && isKeysEqual(key, reserved) ? { ...entry, status: EntityStatus.RESERVED } : entry;
        });

        await gate.expediteSuccessor(...toSettled(await readFirstSendSnapshot(harness, 'm-1')), { status: 'completed' });

        expect(named).toEqual([]);
    });

    it('names nothing when the successor has no pending first send: none admitted, or one already sent', async () => {
        const { harness, gate, named } = await createPendingPairOnTrack();
        const second = await readFirstSendSnapshot(harness, 'm-2');
        await gate.expediteSuccessor(...toSettled(second), { status: 'completed' });
        await runOutboundWorkTask(harness.runtime);
        expect(harness.carrier.sent).toEqual(['m-1', 'm-2']);

        await gate.expediteSuccessor(...toSettled(await readFirstSendSnapshot(harness, 'm-1')), { status: 'completed' });

        expect(named).toEqual([]);
    });
});

/** `m-1` and `m-2` of one track, both pending and due, and a gate over their store that records what it names. */
async function createPendingPairOnTrack(): Promise<NamingGate & { readonly harness: GateHarness; }> {
    const harness = createGateHarness();
    harness.carrier.answers.set('m-1', [NOT_READY]);
    await admitTrackSends(harness, ['m-1', 'm-2']);
    await runUntilNothingDue(harness);
    vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
    return { harness, ...createNamingGate(harness) };
}

interface NamingGate {
    readonly gate: ALOutboundPredecessorGate<OutboundTestPayload>;
    readonly named: string[];
}

/** A gate over the harness's store, beside the lane's own, that records each row it names instead of naming it. */
function createNamingGate(harness: GateHarness): NamingGate {
    const named: string[] = [];
    const gate = new ALOutboundPredecessorGate<OutboundTestPayload>({
        admissionStore: harness.stores.admissionStore,
        isEnded: () => false,
        expediteRow: (effectId) => named.push(effectId),
        nowMs: Date.now
    });
    return { gate, named };
}

type ALOutboundPreparedSendSnapshot = ALOutboundEffectSnapshot<OutboundTestPayload> & {
    readonly payload: Extract<ALOutboundEffectSnapshot<OutboundTestPayload>['payload'], { kind: 'send-prepared'; }>;
};

function toPreparedSend(snapshot: ALOutboundEffectSnapshot<OutboundTestPayload>): ALOutboundPreparedSendSnapshot {
    if (snapshot.payload.kind !== 'send-prepared') {
        throw new Error(`Expected a send, not ${snapshot.payload.kind}`);
    }
    return snapshot as ALOutboundPreparedSendSnapshot;
}

/** A send's work and payload, as the lane hands them to the gate once the send's claim settled. */
function toSettled(
    snapshot: ALOutboundEffectSnapshot<OutboundTestPayload>
): [ALOutboundPreparedSendSnapshot, ALOutboundPreparedSendSnapshot['payload']] {
    const send = toPreparedSend(snapshot);
    return [send, send.payload];
}
