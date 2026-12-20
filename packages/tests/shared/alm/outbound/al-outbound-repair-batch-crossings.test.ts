import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALOutboundControlAdmissionResult,
    ALOutboundPreparedSendResult,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { createDefaultALOutboundDequeueResilience } from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { toALOutboundRepairHintEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';
import { InMemoryQueueBox, QueueBoxUtilities } from '@shared/mod.ts';
import { EntityStatus, toKeyAsString } from '@shared/queuebox/ResourceEntry.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    peekOutboundWorkReadyAt,
    waitForOutboundWorkDrained,
    waitUntil
} from '../outbound-runtime-test-fixture.ts';

/** The outbox type the runtime dequeues: a selection's rows of it admit as one group. */
const OUTBOX_TYPE = 'WS_OUTBOX';

/** What each ordinary send costs on the faked clock: the carrier's time to take one copy. */
const SEND_MS = 1_000;

/** One durable batch after the first control arrived: the effects it claimed, in run order. */
interface ObservedBatch {
    readonly startedAtMs: number;
    readonly claims: readonly string[];
}

/** What one control's admission cost, as its `control-admission` diagnostic states it. */
interface ObservedAdmission {
    readonly typeId: string;
    readonly outcome: string;
    readonly readOperationCount: number;
    readonly commitAttemptCount: number;
    /** The store pair's read sessions and writes since the previous control's verdict: this one's, when they ran back to back. */
    readonly storeCallsSincePreviousAdmission: { readonly readSessions: number; readonly writes: number; };
}

/** When, after the first control reached the lane, its admission settled, its hint was claimed and its repair sent. */
interface ObservedRepair {
    readonly admissionSettledMs: number;
    readonly hintClaimedMs: number;
    readonly repairSentMs: number;
    readonly ordinarySendsBeforeRepair: number;
    readonly batches: readonly ObservedBatch[];
}

interface MeasureInput {
    /** How many unrelated sends the batch the controls arrive in claims. */
    readonly claimsInBatch: number;
    /** Whether each of those sends admits one more unrelated send, so the following batches are not empty. */
    readonly stream: boolean;
    /** The controls that arrive together during the batch's first send, admitted in this order. */
    readonly controls: (track: readonly ALMessage[]) => readonly ALMessage[];
    /** Where the unrelated sends enter: admitted by the runtime (the default), or rows of the outbox it dequeues as one group. */
    readonly unrelatedVia?: 'outbox';
    /** How many send rows the planner prepares for each repaired message; one by default. */
    readonly repairCopies?: number;
}

interface Measured {
    readonly repair: ObservedRepair;
    readonly admissions: readonly ObservedAdmission[];
    readonly repairSends: readonly string[];
    /** The status of the hint row the track's first request raises, or undefined when no such row is held. */
    readonly firstRequestHintStatus: EntityStatus | undefined;
    /** How many times the lane named the first request's hint row to a running batch. */
    readonly firstRequestHintNamed: number;
}

/** An unrelated send the carrier holds until the test has done what arrives during it. */
interface HeldSend {
    readonly label: string;
    readonly release: () => void;
}

/** The carrier's held sends, handed to the test one at a time in the order the carrier took them. */
function createHeldSends(): { hold: (label: string) => Promise<void>; next: () => Promise<HeldSend>; } {
    const handed = [Promise.withResolvers<HeldSend>()];
    let taken = 0;
    return {
        hold: async (label) => {
            const released = Promise.withResolvers<void>();
            handed.at(-1)!.resolve({ label, release: () => released.resolve() });
            handed.push(Promise.withResolvers<HeldSend>());
            await released.promise;
        },
        next: async () => await handed[taken++]!.promise
    };
}

afterEach(() => {
    vi.useRealTimers();
});

function toOrderedMessage(seq: number): ALMessage {
    return {
        ...createOutboundMessage(`track-seq-${seq}`, { ttlMs: 600_000 }),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
    };
}

/** A gap NACK for sequence 2 of the track, the `gapRequestNumber`-th request for it. */
function toGapNack(track: readonly ALMessage[], gapRequestNumber = 1): ALMessage {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `control-gap-${gapRequestNumber}`,
            ts: 1,
            senderId: 'peer-1',
            traceId: 'trace-repair-batch-crossings'
        },
        toTestALNackPayload({
            msgId: track[2]!.id.msgId,
            fromPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(track[0]!)!,
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber
        })
    );
}

/** The `al.control.repair.v3` a receiver sends beside its first gap NACK: the same gap, so the same hint. */
function toGapRepair(track: readonly ALMessage[]): ALMessage {
    return newALRepairControlMessage(
        { v: 4, msgId: 'control-repair', ts: 1, senderId: 'peer-1', traceId: 'trace-repair-batch-crossings' },
        {
            msgId: track[2]!.id.msgId,
            fromPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'missing-seq',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(track[0]!)!,
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber: 1
        }
    );
}

/** The hint row both controls of the first request name: the gap, never the control, is its identity. */
function toFirstRequestHintEffectId(track: readonly ALMessage[]): string {
    return toALOutboundRepairHintEffectId(track[2]!.id.msgId, {
        trigger: 'nack',
        requestedByPeerId: 'peer-1',
        orderingTrackKey: toALOrderingTrackKey(track[0]!)!,
        missingRanges: [{ from: 2, to: 2 }],
        gapRequestNumber: 1,
        failedPeerIds: []
    });
}

/**
 * Sends a three-message ordered track, then holds one batch on a gate send while `claimsInBatch` unrelated sends
 * commit, so the next batch claims them all. The controls arrive during that batch's first send. Each ordinary send
 * advances the faked clock by `SEND_MS`; nothing else does, so every time below counts sends.
 */
async function measureRepairAfterMidBatchControls(input: MeasureInput): Promise<Measured> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000_000_000);
    let measuring = false;
    // One object the carrier and the sink read, set once the controls arrive.
    const arrival: { atMs: number | undefined; } = { atMs: undefined };
    let controlAdmissions: Promise<readonly ALOutboundControlAdmissionResult[]> | undefined;
    let admissionSettledAtMs: number | undefined;
    let repairSentAtMs: number | undefined;
    let ordinarySendsAfterArrival = 0;
    let ordinarySendsBeforeRepair: number | undefined;
    let gateSending = false;
    let heldCount = 0;
    const heldSends = createHeldSends();
    const batches: { startedAtMs: number; claims: readonly { payloadKind: string; startedAtMs: number; }[]; }[] = [];
    const admissions: ObservedAdmission[] = [];
    const repairSends: string[] = [];
    const gate = Promise.withResolvers<ALOutboundPreparedSendResult>();
    const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    const stores = createDefaultOutboundTestStores(outbox);
    const track = [1, 2, 3].map(toOrderedMessage);
    const controls = input.controls(track);
    const storeCalls = { readSessions: 0, writes: 0 };
    const atPreviousAdmission = { ...storeCalls };
    const readWithin = stores.backend.readWithin.bind(stores.backend);
    const write = stores.backend.write.bind(stores.backend);
    vi.spyOn(stores.backend, 'readWithin').mockImplementation(async (read) => {
        storeCalls.readSessions += 1;
        return await readWithin(read);
    });
    vi.spyOn(stores.backend, 'write').mockImplementation(async (apply, executionExpiresAtMs) => {
        storeCalls.writes += 1;
        return await write(apply, executionExpiresAtMs);
    });

    const runtime = createDefaultOutboundTestRuntime({
        stores,
        outbox,
        dequeue: { types: new Set([OUTBOX_TYPE]), resilience: createDefaultALOutboundDequeueResilience() },
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
            repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 4 }
        }),
        planRepairMessage: async (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: Array.from(
                { length: input.repairCopies ?? 1 },
                () => ({ kind: 'repair', label: msg.route.resourceId, seq: String(msg.ordering?.seq) })
            )
        }),
        diagnostics: (event: ALOutboundRuntimeDiagnosticsEvent) => {
            if (!measuring) {
                return;
            }
            if (event.kind === 'control-admission') {
                admissionSettledAtMs ??= Date.now();
                admissions.push({
                    typeId: event.typeId,
                    outcome: event.outcome,
                    readOperationCount: event.readOperationCount!,
                    commitAttemptCount: event.commitAttemptCount!,
                    storeCallsSincePreviousAdmission: {
                        readSessions: storeCalls.readSessions - atPreviousAdmission.readSessions,
                        writes: storeCalls.writes - atPreviousAdmission.writes
                    }
                });
                Object.assign(atPreviousAdmission, storeCalls);
            }
            else if (event.kind === 'effect-drain' && event.lane === 'durable' && arrival.atMs !== undefined) {
                batches.push({ startedAtMs: event.startedAtMs, claims: event.claims });
            }
        },
        // A dequeued group's first row holds its authority read as an admitted send holds its carrier.
        readDequeueAuthority: async (msg) => {
            if (msg.route.resourceId === 'unrelated-0') {
                await heldSends.hold(msg.route.resourceId);
                vi.setSystemTime(Date.now() + SEND_MS);
            }
            return undefined;
        },
        sendPreparedMessage: async (prepared) => {
            if (!measuring) {
                return { status: 'sent', submissionAttempted: true };
            }
            if (prepared.kind === 'repair') {
                repairSends.push(prepared.label!);
                repairSentAtMs ??= Date.now();
                ordinarySendsBeforeRepair ??= ordinarySendsAfterArrival;
                return { status: 'sent', submissionAttempted: true };
            }
            if (prepared.label === 'gate') {
                gateSending = true;
                return await gate.promise;
            }
            if (arrival.atMs !== undefined) {
                ordinarySendsAfterArrival += 1;
            }
            if (
                input.unrelatedVia === undefined && prepared.label!.startsWith('unrelated-') &&
                (input.stream || heldCount === 0)
            ) {
                heldCount += 1;
                await heldSends.hold(prepared.label!);
            }
            vi.setSystemTime(Date.now() + SEND_MS);
            return { status: 'sent', submissionAttempted: true };
        }
    });

    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);

    measuring = true;
    const expedite = vi.spyOn(ALWorkLoop.prototype, 'expedite');
    expect((await runtime.enqueueIfAbsent(createOutboundMessage('gate', { ttlMs: 600_000 }))).verdict)
        .toMatchObject({ kind: 'admitted' });
    await waitUntil(() => gateSending);
    for (let index = 0; index < input.claimsInBatch; index += 1) {
        const unrelated = createOutboundMessage(`unrelated-${index}`, { ttlMs: 600_000 });
        if (input.unrelatedVia === 'outbox') {
            await outbox.enqueueIfAbsent(
                QueueBoxUtilities.toResourceEntryFromMsg(unrelated, OUTBOX_TYPE, Temporal.Instant.fromEpochMilliseconds(Date.now()))
            );
        }
        else {
            expect((await runtime.enqueueIfAbsent(unrelated)).verdict).toMatchObject({ kind: 'admitted' });
        }
    }
    gate.resolve({ status: 'sent', submissionAttempted: true });
    // The controls arrive during the batch's first send; on a stream, each of the batch's sends first admits one more.
    for (let index = 0; index < (input.stream ? input.claimsInBatch : 1); index += 1) {
        const send = await heldSends.next();
        if (input.stream) {
            // Committed before the controls arrive, so the stream send's row is always ahead of the hint's.
            expect((await runtime.enqueueIfAbsent(createOutboundMessage(`stream-${send.label}`, { ttlMs: 600_000 }))).verdict)
                .toMatchObject({ kind: 'admitted' });
        }
        if (index === 0) {
            arrival.atMs = Date.now();
            controlAdmissions = Promise.all(controls.map((control) => runtime.acceptControlMessage(control, 'peer')));
        }
        send.release();
    }

    // Real-time turns: `expect.poll` would advance the faked Date on each of its intervals.
    for (let tries = 0; repairSentAtMs === undefined && tries < 500; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await controlAdmissions;
    // Drained on the faked clock: the real one is decades later, past every row's deadline.
    for (let tries = 0; tries < 500; tries += 1) {
        if (await peekOutboundWorkReadyAt(stores.workQueue, stores.admissionStore.namespace) === undefined) {
            break;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const firstRequestHintKey = toALOutboundWorkKey(stores.admissionStore.namespace, toFirstRequestHintEffectId(track));
    const firstRequestHint = await stores.admissionStore.readWork(firstRequestHintKey);
    const firstRequestHintNamed = expedite.mock.calls
        .flatMap(([keys]) => keys.map(toKeyAsString))
        .filter((key) => key === toKeyAsString(firstRequestHintKey)).length;
    expedite.mockRestore();
    vi.useRealTimers();
    await waitForOutboundWorkDrained(stores);
    await runtime.dispose();

    const arrivedAtMs = arrival.atMs!;
    const hintClaim = batches.flatMap((batch) => batch.claims).find((claim) => claim.payloadKind === 'repair-hint');
    return {
        repair: {
            admissionSettledMs: admissionSettledAtMs! - arrivedAtMs,
            hintClaimedMs: hintClaim!.startedAtMs - arrivedAtMs,
            repairSentMs: repairSentAtMs! - arrivedAtMs,
            ordinarySendsBeforeRepair: ordinarySendsBeforeRepair!,
            batches: batches
                .filter((batch) => batch.claims.length > 0)
                .map((batch) => ({
                    startedAtMs: batch.startedAtMs - arrivedAtMs,
                    claims: batch.claims.map((claim) => claim.payloadKind)
                }))
        },
        admissions,
        repairSends,
        firstRequestHintStatus: firstRequestHint?.status,
        firstRequestHintNamed
    };
}

const SEND = 'send-prepared';
const HINT = 'repair-hint';
const DEQUEUE = 'dequeue-message';

describe('a gap NACK that arrives during a durable batch (D1125: repairs to the front)', () => {
    it.each([4, 8])(
        'with %i sends in the batch, its hint and its repair send run next in the same batch, ahead of the batch\'s other sends',
        async (claimsInBatch) => {
            const { repair } = await measureRepairAfterMidBatchControls({
                claimsInBatch,
                stream: false,
                controls: (track) => [toGapNack(track)]
            });

            expect(repair).toEqual({
                // The admission runs in the batch's turn once the send in flight settles.
                admissionSettledMs: SEND_MS,
                // The hint and its repair send wait for the send in flight alone.
                hintClaimedMs: SEND_MS,
                repairSentMs: SEND_MS,
                ordinarySendsBeforeRepair: 0,
                batches: [{
                    startedAtMs: 0,
                    claims: [SEND, HINT, SEND, ...Array.from({ length: claimsInBatch - 1 }, () => SEND)]
                }]
            });
        }
    );

    it('with a steady stream of sends, the repair still runs after the send in flight, and the stream keeps its order', async () => {
        const { repair } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 4,
            stream: true,
            controls: (track) => [toGapNack(track)]
        });

        expect(repair).toEqual({
            admissionSettledMs: SEND_MS,
            hintClaimedMs: SEND_MS,
            repairSentMs: SEND_MS,
            ordinarySendsBeforeRepair: 0,
            batches: [
                // Ordinary sends wait behind the repair's two rows only: the batch's other three run after them.
                { startedAtMs: 0, claims: [SEND, HINT, SEND, SEND, SEND, SEND] },
                { startedAtMs: 4 * SEND_MS, claims: [SEND, SEND, SEND, SEND] }
            ]
        });
    });

    it('two requests that arrive together go to the front one repair per ordinary send, so no send waits behind both', async () => {
        const { repair, repairSends } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 4,
            stream: false,
            controls: (track) => [toGapNack(track, 1), toGapNack(track, 2)]
        });

        expect(repair.batches).toEqual([{
            startedAtMs: 0,
            // The second hint waits until the next ordinary send began, then runs before the one after it.
            claims: [SEND, HINT, SEND, SEND, HINT, SEND, SEND, SEND]
        }]);
        expect(repairSends).toEqual(['track-seq-2', 'track-seq-2']);
    });
});

describe('repairs that outnumber the batch\'s ordinary claims (D1125 bound)', () => {
    it('let each ordinary claim but the last progress one hint at a time; the batch ends with its selection and the rest run next', async () => {
        const { repair, repairSends } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 2,
            stream: false,
            controls: (track) => [1, 2, 3, 4].map((gapRequestNumber) => toGapNack(track, gapRequestNumber))
        });

        expect(repair.batches).toEqual([
            // One hint before the batch's second, last, send; nothing past the batch's selection.
            { startedAtMs: 0, claims: [SEND, HINT, SEND, SEND] },
            // The three hints held back are the next batch's selection, each but the last with its own send.
            { startedAtMs: 2 * SEND_MS, claims: [HINT, SEND, HINT, SEND, HINT] },
            // The last hint's send, which its run committed behind the batch's last ordinary claim.
            { startedAtMs: 2 * SEND_MS, claims: [SEND] }
        ]);
        expect(repairSends).toEqual(['track-seq-2', 'track-seq-2', 'track-seq-2', 'track-seq-2']);
    });

    it('that arrive once the batch\'s last ordinary claim began hold no batch open: a send committed before them runs first', async () => {
        const { repair } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 1,
            stream: true,
            controls: (track) => [1, 2, 3].map((gapRequestNumber) => toGapNack(track, gapRequestNumber))
        });

        // On the 16.7 s batch of hosted run 50599100565 every expedited claim began after the selection's last one:
        // the sends committed meanwhile and the batch's due retries waited for all of them.
        expect(repair.batches).toEqual([
            { startedAtMs: 0, claims: [SEND] },
            { startedAtMs: SEND_MS, claims: [SEND, HINT, SEND, HINT, SEND, HINT] },
            { startedAtMs: 2 * SEND_MS, claims: [SEND] }
        ]);
    });

    it('make an ordinary claim wait behind one hint and every send row its run committed: the bound is rows', async () => {
        const { repair } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 4,
            stream: false,
            repairCopies: 3,
            controls: (track) => [toGapNack(track, 1), toGapNack(track, 2)]
        });

        expect(repair.batches).toEqual([{
            startedAtMs: 0,
            // Each ordinary send waits behind at most one hint and its three send rows.
            claims: [SEND, HINT, SEND, SEND, SEND, SEND, HINT, SEND, SEND, SEND, SEND, SEND]
        }]);
    });
});

/**
 * A gap NACK arrives during a gate send, the batch's last claim, so the next batch selects its hint alone. A fresh
 * send commits while that hint's run plans its repair. Answers the payload kinds each durable batch claimed from the
 * gate's on, in run order.
 */
async function measureHintAsLastOrdinaryClaim(): Promise<readonly (readonly string[])[]> {
    let measuring = false;
    const batches: (readonly string[])[] = [];
    const gate = Promise.withResolvers<void>();
    const repairPlan = Promise.withResolvers<void>();
    let gateSending = false;
    let repairPlanning = false;
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
            repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 4 }
        }),
        planRepairMessage: async (msg) => {
            if (measuring) {
                repairPlanning = true;
                await repairPlan.promise;
            }
            return { msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ kind: 'repair', label: msg.route.resourceId }] };
        },
        diagnostics: (event) => {
            if (measuring && event.kind === 'effect-drain' && event.lane === 'durable' && event.claims.length > 0) {
                batches.push(event.claims.map((claim) => claim.payloadKind));
            }
        },
        sendPreparedMessage: async (prepared) => {
            if (measuring && prepared.label === 'gate') {
                gateSending = true;
                await gate.promise;
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    const track = [1, 2, 3].map(toOrderedMessage);
    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);
    measuring = true;

    expect((await runtime.enqueueIfAbsent(createOutboundMessage('gate', { ttlMs: 600_000 }))).verdict)
        .toMatchObject({ kind: 'admitted' });
    await vi.waitFor(() => expect(gateSending).toBe(true));
    const admission = runtime.acceptControlMessage(toGapNack(track), 'peer');
    gate.resolve();
    await vi.waitFor(() => expect(repairPlanning).toBe(true));
    expect((await runtime.enqueueIfAbsent(createOutboundMessage('fresh', { ttlMs: 600_000 }))).verdict)
        .toMatchObject({ kind: 'admitted' });
    repairPlan.resolve();
    expect(await admission).toEqual({ kind: 'committed' });
    await waitForOutboundWorkDrained(stores);
    await runtime.dispose();
    return batches;
}

describe('a gap request\'s hint that is its batch\'s last ordinary claim (D1125 bound)', () => {
    it('names none of its sends: they and a send committed during its run are the next selection\'s', async () => {
        const batches = await measureHintAsLastOrdinaryClaim();

        expect(batches).toEqual([
            // The gate: the request arrives during its send, the batch's last claim, so its hint waits.
            [SEND],
            // The hint alone: nothing of its batch is left to run behind its sends.
            [HINT],
            // The fresh send and the repair send, committed during the hint's run, in commit order.
            [SEND, SEND]
        ]);
    });
});

describe('repairs that arrive during a batch of dequeued outbox rows', () => {
    it('take the selection\'s one place: the group\'s rows began with it, so the second waits for the next batch', async () => {
        const { repair, repairSends } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 4,
            stream: false,
            unrelatedVia: 'outbox',
            controls: (track) => [toGapNack(track, 1), toGapNack(track, 2)]
        });

        expect(repair.batches).toEqual([
            // The first repair runs in the group's batch: its rows' admissions began with the selection, so none waits.
            { startedAtMs: 0, claims: [DEQUEUE, DEQUEUE, DEQUEUE, DEQUEUE, HINT, SEND] },
            // The sends the group's admission committed, then the second repair, held back, in commit order.
            { startedAtMs: SEND_MS, claims: [SEND, SEND, SEND, SEND, HINT] },
            // That repair's hint was its batch's last ordinary claim: its send is the next selection's.
            { startedAtMs: 5 * SEND_MS, claims: [SEND] }
        ]);
        expect(repairSends).toEqual(['track-seq-2', 'track-seq-2']);
    });
});

describe('a request\'s second control, whose hint row already exists', () => {
    it('runs its full admission, its authority read and recipient proof first (D707), and adds no second hint run', async () => {
        const { repair, admissions, repairSends, firstRequestHintStatus, firstRequestHintNamed } = await measureRepairAfterMidBatchControls({
            claimsInBatch: 4,
            stream: false,
            // The repair control commits first (147 of 152 hosted chains); the NACK is the request's second control.
            controls: (track) => [toGapRepair(track), toGapNack(track)]
        });

        const [first, second] = admissions;
        expect(first).toMatchObject({ outcome: 'committed', commitAttemptCount: 1 });
        expect(first!.readOperationCount).toBeGreaterThan(0);
        // Its own control history entry commits in one write; the hint row its request already holds is read, not
        // rewritten. Three read sessions and one write are what origin/main's admission spends in this harness; the 18
        // reads are this branch's diagnostic count, which main does not state (the store's own counter moved by 19
        // between the two verdicts on both).
        expect(second).toMatchObject({
            outcome: 'committed',
            commitAttemptCount: 1,
            readOperationCount: 18,
            storeCallsSincePreviousAdmission: { readSessions: 3, writes: 1 }
        });
        expect(firstRequestHintStatus).toBe(EntityStatus.COMPLETED);
        // Only the commit that wrote the hint row names it: the second control's found it written.
        expect(firstRequestHintNamed).toBe(1);
        expect(repairSends).toEqual(['track-seq-2']);
        expect(repair.batches).toEqual([{ startedAtMs: 0, claims: [SEND, HINT, SEND, SEND, SEND, SEND] }]);
    });
});
