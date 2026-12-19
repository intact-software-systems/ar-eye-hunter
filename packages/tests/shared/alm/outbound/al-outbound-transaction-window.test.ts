import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALOutboundDispatchPlan,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    waitForOutboundWorkDrained
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

/** How long the other lane's read has been open when the admission starts. */
const ADMISSION_STARTS_AFTER_MS = 10;

type ControlAdmissionEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'control-admission'; }>;
type CommitPhasesEvent = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'commit-phases'; }>;

interface MeasuredWindows {
    readonly admission: ControlAdmissionEvent;
    readonly repairDispatch: CommitPhasesEvent;
    readonly sends: readonly CommitPhasesEvent[];
}

/** A transaction another lane of the page holds on the database: an event target over its stores, in one mode. */
class HeldTransaction extends EventTarget {
    readonly objectStoreNames: readonly string[];
    readonly mode: IDBTransactionMode;

    constructor(storeNames: string, mode: IDBTransactionMode) {
        super();
        this.objectStoreNames = [storeNames];
        this.mode = mode;
    }
}

/** The one clock the page's recorder and the outbound owner read; the test moves it. */
interface ManualClock {
    nowMs: number;
}

/** A database of another lane of the page, which the recorder observes; each transaction it creates stays open. */
function createObservedDatabase(
    timings: IndexedDbTransactionTimings,
    clock: ManualClock
): IndexedDbTransactionTimings.Database<HeldTransaction> {
    const db = {
        transaction: (storeNames: string | string[], mode: IDBTransactionMode = 'readonly') => {
            // Each creation is a moment of its own, so a window's start and its transactions never tie.
            clock.nowMs += 1;
            return new HeldTransaction(typeof storeNames === 'string' ? storeNames : storeNames.join(), mode);
        }
    };
    timings.observe(db, 'other-lane');
    return db;
}

function toPlan(msg: ALMessage): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ kind: 'send', label: msg.route.resourceId }],
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 3 }
    };
}

function toOrderedMessage(seq: number): ALMessage {
    return {
        ...createOutboundMessage(`track-seq-${seq}`, { ttlMs: 600_000 }),
        ordering: { orderingKey: 'conversation-1', epoch: 0, seq }
    };
}

function toGapNack(track: readonly ALMessage[]): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'control-gap', ts: 1, senderId: 'peer-1', traceId: 'trace-transaction-window' },
        toTestALNackPayload({
            msgId: track[2]!.id.msgId,
            fromPeerId: 'peer-1',
            logicalRecipientPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: toALOrderingTrackKey(track[0]!)!,
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }]
        })
    );
}

/** The scope window of `storeName` on the other lane's database, with nothing in it but what a case states. */
function toOtherLaneScope(
    storeName: string,
    counts: Partial<IndexedDbTransactionTimings.ScopeWindow>
): IndexedDbTransactionTimings.ScopeWindow {
    return {
        owner: 'other-lane',
        storeNames: [storeName],
        mode: 'readonly',
        transactionCount: 0,
        answeredRequestCount: 0,
        waitDurationMs: 0,
        maxWaitDurationMs: 0,
        runDurationMs: 0,
        openAtStartCount: 0,
        openAtStartAgeDurationMs: 0,
        maxOpenAtStartAgeDurationMs: 0,
        openAtStartRunDurationMs: 0,
        ...counts
    };
}

/**
 * Sends a three-message ordered track, then, while another lane holds one read open on the page's database, admits a
 * gap NACK for sequence 2 whose first store read opens one more read, and runs the repair hint it commits. The page's
 * recorder and the owner read one clock, which moves only where this function moves it.
 */
async function measureWindows(timings: IndexedDbTransactionTimings | undefined, clock: ManualClock): Promise<MeasuredWindows> {
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    let hintPlanTransaction: (() => void) | undefined;
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        // The durable pair carries the page's recorder, as an IndexedDB pair of a page with diagnostics on does.
        stores: { ...stores, transactionTimings: timings },
        nowMs: () => clock.nowMs,
        workNowMs: () => clock.nowMs,
        planOutgoingMessage: toPlan,
        planRepairMessage: async (msg) => {
            // The hint's repair plan opens a read before its dispatch starts: the hint's window holds it.
            hintPlanTransaction?.();
            return toPlan(msg);
        },
        diagnostics: (event) => events.push(event),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const track = [1, 2, 3].map(toOrderedMessage);
    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);
    if (timings !== undefined) {
        const db = createObservedDatabase(timings, clock);
        db.transaction('entries', 'readonly');
        const readWithin = stores.backend.readWithin.bind(stores.backend);
        vi.spyOn(stores.backend, 'readWithin').mockImplementationOnce(async (read) => {
            db.transaction('alm-work', 'readonly');
            clock.nowMs += 1;
            return await readWithin(read);
        });
        hintPlanTransaction = () => {
            db.transaction('repair-plan', 'readonly');
            clock.nowMs += 1;
        };
    }
    // The admission starts ADMISSION_STARTS_AFTER_MS after the other lane's read opened.
    clock.nowMs += ADMISSION_STARTS_AFTER_MS;

    expect(await runtime.acceptControlMessage(toGapNack(track), 'peer')).toEqual({ kind: 'committed' });
    const isHintDispatched = () => events.some((event) => event.kind === 'commit-phases' && event.origin === 'repair');
    for (let tries = 0; !isHintDispatched() && tries < 200; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const commits = events.filter((event): event is CommitPhasesEvent => event.kind === 'commit-phases');
    return {
        admission: events.find((event): event is ControlAdmissionEvent => event.kind === 'control-admission')!,
        repairDispatch: commits.find((event) => event.origin === 'repair')!,
        sends: commits.filter((event) => event.origin !== 'repair')
    };
}

describe('the IndexedDB transaction window of an outbound step', () => {
    it('states, last on a peer control\'s admission, the transactions it created and those already open', async () => {
        const clock = { nowMs: Date.now() };
        const timings = new IndexedDbTransactionTimings({ nowMs: () => clock.nowMs, capacity: 64 });
        const { admission } = await measureWindows(timings, clock);

        expect(admission.transactionWindow).toEqual({
            truncated: false,
            scopes: [
                // Open for ADMISSION_STARTS_AFTER_MS when the admission started, and through its two moments.
                toOtherLaneScope('entries', {
                    openAtStartCount: 1,
                    openAtStartAgeDurationMs: ADMISSION_STARTS_AFTER_MS,
                    maxOpenAtStartAgeDurationMs: ADMISSION_STARTS_AFTER_MS,
                    openAtStartRunDurationMs: 2
                }),
                // Opened by the admission's first read and never answered: it waited from then to the admission's end.
                toOtherLaneScope('alm-work', { transactionCount: 1, waitDurationMs: 1, maxWaitDurationMs: 1 })
            ]
        });
        expect(Object.keys(admission).at(-1)).toBe('transactionWindow');
    });

    it('states it last on a repair dispatch\'s commit, from the start of the hint\'s run, and on no other commit', async () => {
        const clock = { nowMs: Date.now() };
        const timings = new IndexedDbTransactionTimings({ nowMs: () => clock.nowMs, capacity: 64 });
        const { repairDispatch, sends } = await measureWindows(timings, clock);

        expect(repairDispatch.transactionWindow).toMatchObject({
            truncated: false,
            scopes: [
                { owner: 'other-lane', storeNames: ['entries'], openAtStartCount: 1 },
                { owner: 'other-lane', storeNames: ['alm-work'], openAtStartCount: 1 },
                // Opened by the hint's run before its dispatch: inside the window, which starts at the hint's run.
                { owner: 'other-lane', storeNames: ['repair-plan'], transactionCount: 1, openAtStartCount: 0 }
            ]
        });
        expect(Object.keys(repairDispatch).at(-1)).toBe('transactionWindow');
        expect(sends.length).toBeGreaterThan(0);
        for (const send of sends) {
            expect(Object.keys(send)).not.toContain('transactionWindow');
        }
    });

    it('states no window on any event when the page records no transactions', async () => {
        const { admission, repairDispatch } = await measureWindows(undefined, { nowMs: Date.now() });

        expect(Object.keys(admission)).not.toContain('transactionWindow');
        expect(Object.keys(repairDispatch)).not.toContain('transactionWindow');
    });
});
