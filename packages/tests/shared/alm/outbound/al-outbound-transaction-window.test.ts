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

/** A database the page's recorder observes; each transaction it creates stays open. */
function createObservedDatabase(
    timings: IndexedDbTransactionTimings
): IndexedDbTransactionTimings.Database<HeldTransaction> {
    const db = {
        transaction: (storeNames: string | string[], mode: IDBTransactionMode = 'readonly') =>
            new HeldTransaction(typeof storeNames === 'string' ? storeNames : storeNames.join(), mode)
    };
    timings.observe(db);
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

/**
 * Sends a three-message ordered track, then, while another lane holds one read open on the page's database, admits a
 * gap NACK for sequence 2 whose first store read opens one more read, and runs the repair hint it commits.
 */
async function measureWindows(timings: IndexedDbTransactionTimings | undefined): Promise<MeasuredWindows> {
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const stores = createDefaultOutboundTestStores();
    const runtime = createDefaultOutboundTestRuntime({
        // The durable pair carries the page's recorder, as an IndexedDB pair of a page with diagnostics on does.
        stores: { ...stores, transactionTimings: timings },
        planOutgoingMessage: toPlan,
        planRepairMessage: async (msg) => toPlan(msg),
        diagnostics: (event) => events.push(event),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const track = [1, 2, 3].map(toOrderedMessage);
    for (const message of track) {
        await enqueueOutboundOrThrow(runtime, message);
    }
    await waitForOutboundWorkDrained(stores);
    if (timings !== undefined) {
        const db = createObservedDatabase(timings);
        db.transaction('entries', 'readonly');
        const readWithin = stores.backend.readWithin.bind(stores.backend);
        vi.spyOn(stores.backend, 'readWithin').mockImplementationOnce(async (read) => {
            db.transaction('alm-work', 'readonly');
            return await readWithin(read);
        });
    }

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
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 64 });
        const { admission } = await measureWindows(timings);

        expect(admission.transactionWindow).toEqual({
            truncated: false,
            scopes: [
                {
                    storeNames: ['entries'],
                    mode: 'readonly',
                    transactionCount: 0,
                    waitDurationMs: 0,
                    maxWaitDurationMs: 0,
                    runDurationMs: 0,
                    openAtStartCount: 1
                },
                {
                    storeNames: ['alm-work'],
                    mode: 'readonly',
                    transactionCount: 1,
                    waitDurationMs: 0,
                    maxWaitDurationMs: 0,
                    runDurationMs: 0,
                    openAtStartCount: 0
                }
            ]
        });
        expect(Object.keys(admission).at(-1)).toBe('transactionWindow');
    });

    it('states it last on a repair dispatch\'s commit, and on no other commit', async () => {
        const timings = new IndexedDbTransactionTimings({ nowMs: () => 0, capacity: 64 });
        const { repairDispatch, sends } = await measureWindows(timings);

        expect(repairDispatch.transactionWindow).toMatchObject({
            truncated: false,
            scopes: [
                { storeNames: ['entries'], openAtStartCount: 1 },
                { storeNames: ['alm-work'], openAtStartCount: 1 }
            ]
        });
        expect(Object.keys(repairDispatch).at(-1)).toBe('transactionWindow');
        expect(sends.length).toBeGreaterThan(0);
        for (const send of sends) {
            expect(Object.keys(send)).not.toContain('transactionWindow');
        }
    });

    it('states no window on any event when the page records no transactions', async () => {
        const { admission, repairDispatch } = await measureWindows(undefined);

        expect(Object.keys(admission)).not.toContain('transactionWindow');
        expect(Object.keys(repairDispatch)).not.toContain('transactionWindow');
    });
});
