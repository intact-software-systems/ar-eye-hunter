import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey, type ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import type { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALOutboundPlanner, ALOutboundRepairHint } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { ALOutboundDispatchAdmission } from '@shared/alm/outbound/al-outbound-dispatch-admission.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    isALOutboundRepairDispatchSkipped,
    toALOutboundRepairDispatchInput,
    type ALOutboundCommitRepairInput
} from '@shared/alm/outbound/al-outbound-repair-retransmission.ts';
import {
    toALOutboundRepairGapAttemptIdentity,
    toALOutboundRepairRequesterKey
} from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import '../../../setup-browser-indexeddb.ts';
import { createOrderedRoomBroadcast } from '../lost-repair-frame-link.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createIndexedDbOutboundTestStores,
    drainOutboundWorkDueNow,
    enqueueOutboundOrThrow,
    trackOutboundTestAcks,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const REQUESTER = 'peer-1';
const REPAIR_MAX_ATTEMPTS = 4;
/** Six missing sequences of one ordering track, reported by every frame that arrives above them. */
const GAP: readonly ALSeqRange[] = [{ from: 2, to: 2 }, { from: 4, to: 6 }, { from: 8, to: 9 }];
const GAP_SEQS = [2, 4, 5, 6, 8, 9];

interface RepairFrame {
    /** Absent when the copy is the same for every requester. */
    readonly toPeerId: string | undefined;
    readonly seq: number | undefined;
}

interface GapReport {
    readonly revealing: ALMessage;
    readonly missingRanges: readonly ALSeqRange[];
    readonly requester?: string;
    readonly gapRequestNumber?: number;
    /** Peers the repair plan addresses beside the requester while this report's work runs. */
    readonly relayPeerIds?: readonly string[];
}

/** What a send asks its sender to track beside the repair. */
type RepairedSendTracking = Pick<ALOutboundDispatchPlan<OutboundTestPayload>, 'ackTracking' | 'supersedenceTracking' | 'recordsSentPositions'>;

/** How the sender's planner shapes its sends and their repairs. */
interface ServedRepairSenderShape {
    readonly toTracking: (msg: ALMessage) => RepairedSendTracking;
    /** A copy that names its receiver, or one with the same bytes for every requester, as the WS client re-sends. */
    readonly repairCopy: 'addressed' | 'shared';
}

const ADDRESSED_REPAIRS: ServedRepairSenderShape = { toTracking: () => ({}), repairCopy: 'addressed' };

interface ServedRepairSender {
    readonly repairFrames: readonly RepairFrame[];
    /** The message of every repair dispatch that committed, as the lane's `commit-phases` diagnostic names it. */
    readonly repairCommits: readonly string[];
    /** Admits the messages in order and runs the work they leave. */
    send(messages: readonly ALMessage[]): Promise<void>;
    /** Admits one gap NACK and runs the work it leaves. */
    report(report: GapReport): Promise<void>;
}

// Breaks when a hint that names only attempts already served reads and commits each of them again. A receiver reports a
// standing gap at every later frame under one request number, so a long queue of such hints holds back the sends behind
// it (48 rows in an ALM conformance run held three sends past their deadline).
describe('a repair hint whose attempts are already served', () => {
    it('commits no dispatch and writes no frame for seven later reports of one gap', async () => {
        const { sender, sent } = await createSenderOfTrack(17);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });
        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual(GAP_SEQS);

        for (const revealing of sent.slice(10)) {
            await sender.report({ revealing, missingRanges: GAP });
        }

        expect(sender.repairCommits).toHaveLength(GAP_SEQS.length);
        expect(sender.repairFrames).toHaveLength(GAP_SEQS.length);
    });

    it('is recognised by a sender that starts again over the same rows', async () => {
        const { stores, sender, sent } = await createSenderOfTrack(12);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        const reloaded = createServedRepairSender(stores, ADDRESSED_REPAIRS);
        await reloaded.report({ revealing: sent[10]!, missingRanges: GAP });

        expect(reloaded.repairCommits).toEqual([]);
        expect(reloaded.repairFrames).toEqual([]);
    });

    it('writes and charges every sequence again for the next request number', async () => {
        const { stores, sender, sent } = await createSenderOfTrack(10);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        await sender.report({ revealing: sent[9]!, missingRanges: GAP, gapRequestNumber: 2 });

        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual([...GAP_SEQS, ...GAP_SEQS]);
        expect(await readRepairAttempts(stores, sent[1]!)).toEqual({
            [toALOutboundRepairRequesterKey({ requestedByPeerId: REQUESTER })]: 2
        });
    });

    it('writes the one sequence of a wider report that no attempt served', async () => {
        const { sender, sent } = await createSenderOfTrack(12);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        await sender.report({ revealing: sent[11]!, missingRanges: [...GAP, { from: 11, to: 11 }] });

        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual([...GAP_SEQS, 11]);
    });

    it('writes another requester its own copies when every requester gets the same bytes', async () => {
        const { sender, sent } = await createSenderOfTrack(10, { ...ADDRESSED_REPAIRS, repairCopy: 'shared' });
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });

        await sender.report({ revealing: sent[9]!, missingRanges: GAP, requester: 'peer-2' });

        expect(sender.repairFrames.map((frame) => frame.seq)).toEqual([...GAP_SEQS, ...GAP_SEQS]);
    });

    it('writes the copy a later report\'s plan adds to a served attempt', async () => {
        const { sender, sent } = await createSenderOfTrack(3);
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });

        await sender.report({ revealing: sent[2]!, missingRanges, relayPeerIds: ['relay'] });

        expect(sender.repairFrames.map((frame) => frame.toPeerId)).toEqual([REQUESTER, 'relay']);
    });

    it('still moves the deadline of a receipt the repair tracks', async () => {
        useFakeDate();
        const { stores, sender, sent } = await createSenderOfTrack(3, { ...ADDRESSED_REPAIRS, toTracking: toReceiptTracking });
        const readDeadlineAtMs = async () =>
            (await stores.admissionStore.readPendingAck({ originPeerId: sent[0]!.id.senderId, msgId: sent[0]!.id.msgId }))!.deadlineAtMs;
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });
        const servedDeadlineAtMs = await readDeadlineAtMs();

        vi.setSystemTime(Date.now() + 5_000);
        await sender.report({ revealing: sent[2]!, missingRanges });

        expect(await readDeadlineAtMs() - servedDeadlineAtMs).toBe(5_000);
        expect(sender.repairFrames).toHaveLength(1);
    });

    it('still renews the last use of the repaired message\'s supersedence key', async () => {
        useFakeDate();
        const { stores, sender, sent } = await createSenderOfTrack(3, { ...ADDRESSED_REPAIRS, toTracking: toSupersedenceTracking });
        const readLastUseAtMs = async () => (await readOutgoing(stores, sent[0]!, toSupersedenceTracking(sent[0]!))).supersedence.latest!.updatedAtMs;
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });
        const servedUseAtMs = await readLastUseAtMs();

        vi.setSystemTime(Date.now() + 5_000);
        await sender.report({ revealing: sent[2]!, missingRanges });

        expect(await readLastUseAtMs() - servedUseAtMs).toBe(5_000);
        expect(sender.repairFrames).toHaveLength(1);
    });

    it('still finds an earlier request number served after the next one commits', async () => {
        const { sender, sent } = await createSenderOfTrack(11);
        await sender.report({ revealing: sent[9]!, missingRanges: GAP });
        await sender.report({ revealing: sent[9]!, missingRanges: GAP, gapRequestNumber: 2 });

        await sender.report({ revealing: sent[10]!, missingRanges: GAP });

        // The sent row keeps the first number's sends beside the second's; a commit would write no frame either way.
        expect(sender.repairCommits).toHaveLength(2 * GAP_SEQS.length);
    });
});

// Breaks when the repair charge asks for every send of an attempt rather than any: an attempt whose later plan adds a
// copy commits again for that copy, and an unnumbered request would be charged a second time.
describe('the repair charge of an attempt whose plan changes', () => {
    it('charges the attempt once though its second commit writes a new copy', async () => {
        const stores = createDefaultOutboundTestStores();
        const { sent } = await createSenderOfTrack(1, ADDRESSED_REPAIRS, stores);
        const stored = (await stores.admissionStore.readSentMessage(sent[0]!.id.msgId))!.msg;
        const unnumbered = { ...toFirstReportRepair(stored, [{ from: 1, to: 1 }], ADDRESSED_REPAIRS), requestNumber: undefined };
        const admission = createRepairDispatchAdmission(stores);
        await admission.commit(toALOutboundRepairDispatchInput(unnumbered));

        const grown = { ...unnumbered, plan: toRepairPlan(stored, [REQUESTER, 'relay'], ADDRESSED_REPAIRS) };
        const { committed } = await admission.commit(toALOutboundRepairDispatchInput(grown));

        expect(committed).toBe(true);
        expect(await readRepairAttempts(stores, sent[0]!)).toEqual({ [unnumbered.requesterKey]: 1 });
    });

    // Breaks when the charge asks for a send of the copies the attempt plans now rather than for any send of the
    // attempt: a re-planned copy (a hint run again across a layout change) names a send no commit wrote (D1107).
    it('charges the attempt once though its second commit re-plans its copy', async () => {
        const stores = createDefaultOutboundTestStores();
        const { sent } = await createSenderOfTrack(1, ADDRESSED_REPAIRS, stores);
        const stored = (await stores.admissionStore.readSentMessage(sent[0]!.id.msgId))!.msg;
        const unnumbered = { ...toFirstReportRepair(stored, [{ from: 1, to: 1 }], ADDRESSED_REPAIRS), requestNumber: undefined };
        const admission = createRepairDispatchAdmission(stores);
        await admission.commit(toALOutboundRepairDispatchInput(unnumbered));

        const replannedCopy = { kind: 'repair', toPeerId: REQUESTER, route: 'relayed' };
        const replanned = { ...unnumbered, plan: { ...unnumbered.plan, preparedMessages: [replannedCopy] } };
        const { committed } = await admission.commit(toALOutboundRepairDispatchInput(replanned));

        expect(committed).toBe(true);
        expect(await readRepairAttempts(stores, sent[0]!)).toEqual({ [unnumbered.requesterKey]: 1 });
    });
});

// Breaks when the cap on a hint's re-plans counts anything but the hint's own runs (D1107, the maintainer's second
// ruling): each route's report is its own hint, whose first run sends whatever another route sent for the attempt; a
// hint's first rerun sends what it re-plans, whatever the sends before it; a later run sends no copy the attempt has not
// sent. The count is the hint's work-row claims, so a run that re-sent its copy, or a claim that failed before it
// dispatched, spends one. The sent row does not name a send's route, so the check cannot tell the hint's own earlier
// send from another route's: a hint whose first two claims failed sends nothing at its third once another route has
// sent, the limit the maintainer ruled to state.
describe('the cap on a repair hint\'s runs', () => {
    it.each<[string, readonly (readonly string[])[], readonly string[], number, boolean]>([
        ['a first run beside another route\'s send', [['route-1']], ['route-2'], 1, false],
        ['a rerun that re-plans two copies into one', [['route-1', 'route-2']], ['route-3'], 2, false],
        ['a rerun that re-plans its copy', [['route-1']], ['route-2'], 2, false],
        ['a run past the rerun that plans a copy its attempt has not sent', [['route-1'], ['route-2']], ['route-3'], 3, true],
        ['a third claim beside one send of its attempt, its own or another route\'s', [['route-1']], ['route-2'], 3, true],
        ['a run past the rerun whose attempt has sent nothing', [], ['route-1'], 3, false],
        ['a run past the rerun whose copies are all sent', [['route-1'], ['route-2']], ['route-2'], 3, true]
    ])('%s', async (_run, committedPlans, plannedRoutes, hintClaims, skipped) => {
        const stores = createDefaultOutboundTestStores();
        const { sent } = await createSenderOfTrack(1, ADDRESSED_REPAIRS, stores);
        const stored = (await stores.admissionStore.readSentMessage(sent[0]!.id.msgId))!.msg;
        const repair = toFirstReportRepair(stored, [{ from: 1, to: 1 }], ADDRESSED_REPAIRS);
        const withRoutes = (routes: readonly string[]) => ({
            ...repair.plan,
            preparedMessages: routes.map((route) => ({ kind: 'repair', toPeerId: REQUESTER, route }))
        });
        const admission = createRepairDispatchAdmission(stores);
        for (const routes of committedPlans) {
            await admission.commit(toALOutboundRepairDispatchInput({ ...repair, plan: withRoutes(routes) }));
        }
        const { storedMessage } = await readOutgoing(stores, sent[0]!, {});

        expect(isALOutboundRepairDispatchSkipped({
            stored: storedMessage!,
            plan: withRoutes(plannedRoutes),
            attemptIdentity: repair.attemptIdentity,
            hintClaims
        })).toBe(skipped);
    });
});

// Breaks when a repair commit gains a write the served check does not know about: a dispatch the check finds served must
// change no stored value but the versions when it commits once more, and one it does not find served must change another.
// Either way the commit renews the retention of the message's owner and sent rows, which counts from the message's last
// commit. The sender-version and message-version rows are left out: every commit moves them, so a comparison could not
// tell a new write from that move, and a served dispatch leaves them where the last commit put them.
describe('the served check against the commit it skips', () => {
    it.each<[string, ServedRepairSenderShape, boolean]>([
        ['plans nothing beside its copies', ADDRESSED_REPAIRS, true],
        ['tracks a receipt', { ...ADDRESSED_REPAIRS, toTracking: toReceiptTracking }, false],
        ['tracks a supersedence key', { ...ADDRESSED_REPAIRS, toTracking: toSupersedenceTracking }, false]
    ])('a served repair that %s', async (_plan, shape, served) => {
        useFakeDate();
        const stores = createDefaultOutboundTestStores();
        const { sender, sent } = await createSenderOfTrack(2, shape, stores);
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });
        // The repair re-sends the message as its sender stored it, with what its admission stamped.
        const stored = (await stores.admissionStore.readSentMessage(sent[0]!.id.msgId))!.msg;
        const repair = toFirstReportRepair(stored, missingRanges, shape);
        const dispatch = toALOutboundRepairDispatchInput(repair);
        const { storedMessage } = await readOutgoing(stores, sent[0]!, shape.toTracking(sent[0]!));
        const isServed = isALOutboundRepairDispatchSkipped({
            stored: storedMessage!,
            plan: repair.plan,
            attemptIdentity: repair.attemptIdentity,
            hintClaims: 1
        });
        const rowsBefore = readRowsBesideVersions(stores.backend);

        vi.setSystemTime(Date.now() + 5_000);
        await createRepairDispatchAdmission(stores).commit(dispatch);

        const changes = toRowChanges(rowsBefore, readRowsBesideVersions(stores.backend));
        expect({ isServed, valuesChanged: changes.values.length > 0, renewedRows: changes.renewedRows }).toEqual({
            isServed: served,
            valuesChanged: !served,
            renewedRows: ['msg-owner', 'sent']
        });
    });

    // A commit of such a plan would record the positions on a row that holds none, which also changes its sends'
    // content; the check refuses to skip it rather than know which plans a repair commit records for.
    it('finds no repair served once its plan states the sent positions it records', async () => {
        const stores = createDefaultOutboundTestStores();
        const { sender, sent } = await createSenderOfTrack(2, ADDRESSED_REPAIRS, stores);
        const missingRanges = [{ from: 1, to: 1 }];
        await sender.report({ revealing: sent[1]!, missingRanges });
        const stored = (await stores.admissionStore.readSentMessage(sent[0]!.id.msgId))!.msg;
        const repair = toFirstReportRepair(stored, missingRanges, ADDRESSED_REPAIRS);
        const { storedMessage } = await readOutgoing(stores, sent[0]!, {});
        const isServed = (plan: ALOutboundDispatchPlan<OutboundTestPayload>) =>
            isALOutboundRepairDispatchSkipped({
                stored: storedMessage!,
                plan,
                attemptIdentity: repair.attemptIdentity,
                hintClaims: 1
            });

        expect({
            asCommitted: isServed(repair.plan),
            recordingPositions: isServed({ ...repair.plan, recordsSentPositions: [REQUESTER] })
        }).toEqual({ asCommitted: true, recordingPositions: false });
    });
});

function useFakeDate(): void {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
}

function toReceiptTracking(): RepairedSendTracking {
    return { ackTracking: trackOutboundTestAcks([REQUESTER]) };
}

function toSupersedenceTracking(msg: ALMessage): RepairedSendTracking {
    return { supersedenceTracking: { enabled: true, algo: 'latest-wins', key: `key-${msg.id.msgId}` } };
}

/** A sender whose track of `length` sequences left once, each frame ahead of any report. */
async function createSenderOfTrack(
    length: number,
    shape = ADDRESSED_REPAIRS,
    stores: ALOutboundRuntimeStores<OutboundTestPayload> = createIndexedDbOutboundTestStores({
        observer: createPassThroughIndexedDbOperationObserver(),
        namespace: 'served-repair-attempt'
    })
) {
    const sender = createServedRepairSender(stores, shape);
    const sent = Array.from({ length }, (_, index): ALMessage => ({
        ...createOrderedRoomBroadcast(`track-${index + 1}`, 'none'),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq: index + 1 }
    }));
    await sender.send(sent);
    return { stores, sender, sent };
}

function createServedRepairSender(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    shape: ServedRepairSenderShape
): ServedRepairSender {
    const repairFrames: RepairFrame[] = [];
    const repairCommits: string[] = [];
    let relayPeerIds: readonly string[] = [];
    const planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send' }],
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: REPAIR_MAX_ATTEMPTS },
        ...shape.toTracking(msg)
    });
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage,
        planRepairMessage: async (msg, request) => toRepairPlan(msg, [request.requestedByPeerId!, ...relayPeerIds], shape),
        diagnostics: (event) => {
            if (event.kind === 'commit-phases' && event.origin === 'repair' && event.commitOutcome === 'committed') {
                repairCommits.push(event.msgId);
            }
        },
        sendPreparedMessage: async (prepared, _phase, lifecycle) => {
            if (prepared['kind'] === 'repair') {
                repairFrames.push({ toPeerId: prepared['toPeerId'], seq: lifecycle.canonicalMessage.ordering?.seq });
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return {
        repairFrames,
        repairCommits,
        send: async (messages) => {
            for (const message of messages) {
                await enqueueOutboundOrThrow(runtime, message);
            }
            await drainOutboundWorkDueNow(runtime, stores);
        },
        report: async (report) => {
            relayPeerIds = report.relayPeerIds ?? [];
            const admitted = await runtime.acceptControlMessage(toGapNack(report), 'peer');
            expect(admitted.kind).toBe('committed');
            await drainOutboundWorkDueNow(runtime, stores);
        }
    };
}

/** The repair plan for the copies to `toPeerIds`, one per receiver unless the copy is the same for every requester. */
function toRepairPlan(
    msg: ALMessage,
    toPeerIds: readonly string[],
    shape: ServedRepairSenderShape
): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: shape.repairCopy === 'shared'
            ? [{ kind: 'repair' }]
            : toPeerIds.map((toPeerId) => ({ kind: 'repair', toPeerId })),
        ...shape.toTracking(msg)
    };
}

/** The repair of `msg` that the first report of `missingRanges` committed: its first page's only sequence. */
function toFirstReportRepair(
    msg: ALMessage,
    missingRanges: readonly ALSeqRange[],
    shape: ServedRepairSenderShape
): ALOutboundCommitRepairInput<OutboundTestPayload> {
    const hint: ALOutboundRepairHint = {
        trigger: 'nack',
        requestedByPeerId: REQUESTER,
        logicalRecipientPeerId: REQUESTER,
        failedPeerIds: [],
        missingRanges,
        gapRequestNumber: 1
    };
    return {
        msg,
        plan: toRepairPlan(msg, [REQUESTER], shape),
        requesterKey: toALOutboundRepairRequesterKey(hint),
        maxAttempts: REPAIR_MAX_ATTEMPTS,
        requestNumber: hint.gapRequestNumber,
        attemptIdentity: toALOutboundRepairGapAttemptIdentity(hint, toALOrderingTrackKey(msg)!, missingRanges[0]!.from),
        repairHint: undefined
    };
}

function createRepairDispatchAdmission(stores: OutboundTestStores): ALOutboundDispatchAdmission<OutboundTestPayload> {
    return new ALOutboundDispatchAdmission<OutboundTestPayload>({
        transactionTimings: undefined,
        lane: 'durable',
        admissionStore: stores.admissionStore,
        toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
        decodePreparedMessage: decodeOutboundTestPayload,
        clock: { nowMs: Date.now },
        signAdmittedMessage: undefined,
        diagnostics: undefined,
        settlements: () => {}
    });
}

interface StoredRow {
    readonly value: string;
    readonly expireAtTimestamp: number | undefined;
}

interface RowChanges {
    /** The keys whose stored value changed, appeared or went. */
    readonly values: readonly string[];
    /** The kinds of the rows whose value stayed and whose retention was renewed, as their keys name them. */
    readonly renewedRows: readonly string[];
}

/** Every admission row and work entry as stored now, by key, except the version rows every commit moves. */
function readRowsBesideVersions(backend: InMemoryAdmissionBackend): ReadonlyMap<string, StoredRow> {
    const rows = new Map<string, StoredRow>();
    for (const key of backend.peekKeys()) {
        const row = backend.peek(key)!;
        if (!/:(msg-)?version:/.test(key)) {
            rows.set(key, { value: JSON.stringify(row.value), expireAtTimestamp: row.expireAtTimestamp });
        }
    }
    for (const key of backend.workQueue.peekKeys()) {
        rows.set(`work:${key}`, { value: JSON.stringify(backend.workQueue.peek(key)), expireAtTimestamp: undefined });
    }
    return rows;
}

function toRowChanges(before: ReadonlyMap<string, StoredRow>, after: ReadonlyMap<string, StoredRow>): RowChanges {
    const keys = [...new Set([...before.keys(), ...after.keys()])];
    const values = keys.filter((key) => before.get(key)?.value !== after.get(key)?.value);
    const renewed = keys.filter((key) => !values.includes(key) && before.get(key)!.expireAtTimestamp !== after.get(key)!.expireAtTimestamp);
    return { values, renewedRows: renewed.map((key) => key.split(':')[1]!).sort() };
}

function toGapNack({ revealing, missingRanges, requester = REQUESTER, gapRequestNumber = 1 }: GapReport): ALMessage {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `gap-${requester}-${revealing.id.msgId}-${gapRequestNumber}`,
            ts: 1,
            senderId: requester,
            traceId: 'trace-served-repair-attempt'
        },
        toTestALNackPayload({
            msgId: revealing.id.msgId,
            fromPeerId: requester,
            logicalRecipientPeerId: requester,
            toPeerId: revealing.id.senderId,
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(revealing)!,
            expectedSeq: missingRanges[0]!.from,
            missingRanges,
            gapRequestNumber
        })
    );
}

/** How many of each requester's attempts the message's repair budget has charged. */
async function readRepairAttempts(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    msg: ALMessage
): Promise<Readonly<Record<string, number>> | undefined> {
    return (await readOutgoing(stores, msg, {})).repairAttempt?.attemptsByRequester;
}

async function readOutgoing(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    msg: ALMessage,
    tracking: RepairedSendTracking
) {
    return await stores.admissionStore.readOutgoingMessage({
        msg,
        planner: (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            ...tracking
        }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: false
    });
}
