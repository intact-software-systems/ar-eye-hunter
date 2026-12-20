import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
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
import { ALOutboundPredecessorGate } from '@shared/alm/outbound/lane/al-outbound-predecessor-gate.ts';
import {
    toALOutboundRepairGapAttemptIdentity,
    toALOutboundRepairRequesterKey
} from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    OUTBOUND_TEST_SEND_PLANNER,
    runOutboundWorkTask,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../outbound-test-payload.ts';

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

    it('names a due predecessor the batch did not select ahead of its remaining claims, and charges the held send no attempt', async () => {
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

        expect(harness.carrier.calls.slice(heldCalls)).toEqual(['m-1', ...unordered]);
        expect(await readFirstSendAttempts(harness, 'm-2')).toBe(0);
        vi.setSystemTime(Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS);
        await runOutboundWorkTask(harness.runtime);
        expect(harness.carrier.sent).toEqual(['m-1', ...unordered, 'm-2']);
    });

    it('names a pending predecessor only once it is due: one in its carrier\'s retry delay would take a place for nothing', async () => {
        const harness = createGateHarness();
        const retryAfterMs = 200;
        harness.carrier.answers.set('m-1', [{ ...NOT_READY, retryAfterMs }]);
        await admitTrackSends(harness, ['m-1', 'm-2']);
        await runUntilNothingDue(harness);
        const named: string[] = [];
        const gate = new ALOutboundPredecessorGate({
            admissionStore: harness.stores.admissionStore,
            isEnded: () => false,
            expediteRow: (effectId) => named.push(effectId),
            nowMs: Date.now
        });
        const held = await readFirstSendSnapshot(harness, 'm-2');
        if (held.payload.kind !== 'send-prepared') {
            throw new Error('Expected the first send of m-2');
        }

        expect(await gate.readHold(held, held.payload)).toEqual({ status: 'not-ready', readyAtMs: Date.now() + AL_SUBMISSION_NOT_READY_RETRY_MS });
        expect(named).toEqual([]);
        vi.setSystemTime(Date.now() + retryAfterMs);
        expect(await gate.readHold(held, held.payload)).toMatchObject({ status: 'not-ready' });
        expect(named).toEqual([(await readFirstSendSnapshot(harness, 'm-1')).effectId]);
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
        const unadmitted = createTrackSend('m-1', {});
        const second = createTrackSend('m-2', {});
        await admitMessage(harness, 'm-2', { ...second, ordering: { orderingKey: 'chat', epoch: 0, seq: 2 } });
        expect(await harness.stores.admissionStore.readOrderingPredecessor(toALOrderingTrackKey(second)!, 1))
            .toBeUndefined();

        await runOutboundWorkTask(harness.runtime);

        expect(unadmitted.ordering).toBeUndefined();
        expect(harness.carrier.sent).toEqual(['m-2']);
    });

    it('attempts a first send whose predecessor\'s pending first send serves none of its recipients', async () => {
        const harness = createGateHarness(ADDRESSED_PLANNER);
        harness.carrier.answers.set('m-1@b', [NOT_READY_FOR_LONG]);
        await admitTrackSends(harness, ['m-1@b', 'm-2@c']);

        await runUntilNothingDue(harness);

        expect(harness.carrier.sent).toEqual(['m-2@c']);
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

    it('holds no unordered send', async () => {
        const harness = createGateHarness();
        harness.carrier.answers.set('u-1', [NOT_READY]);
        await admitTrackSends(harness, ['u-1', 'u-2'], { orderingKey: undefined });
        const predecessorReads = vi.spyOn(harness.stores.admissionStore, 'readOrderingPredecessor');

        await runOutboundWorkTask(harness.runtime);

        expect(harness.carrier.calls).toEqual(['u-1', 'u-2']);
        expect(predecessorReads).not.toHaveBeenCalled();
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
    const { admissionStore } = harness.stores;
    const stored = await admissionStore.readStoredMessage(harness.admitted.get(name)!.id.msgId);
    const entry = await admissionStore.readWork(toALOutboundWorkKey(NAMESPACE, stored!.sendEffectIds[0]!));
    return await admissionStore.readWorkSnapshot(entry!, undefined);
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
