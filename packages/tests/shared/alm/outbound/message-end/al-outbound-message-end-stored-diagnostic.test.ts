import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type {
    ALOutboundRuntimeDiagnosticsEvent,
    ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { computeALOutboundWorkEntry } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { writeALOutboundMessageEnd } from '@shared/alm/outbound/message-end/write-al-outbound-message-end.ts';
import { toALOutboundEndMessageEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import {
    conflictOutboundCommitAttempts,
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    drainOutboundWorkDueNow,
    holdOutboundClaims,
    trackOutboundTestAcks
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';
import {
    createOutboundTestSession,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership
} from '../../session-outbound-test-runtime.ts';
import { readPendingOutboundWorkKinds } from '../outbound-timeline-test-fixture.ts';
import { openPageOwner, readEndMessageRow } from './outbound-page-owner-fixture.ts';

const NAMESPACE = 'message-end-stored';

type StoredEnd = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'message-end-stored'; }>;

/** What the durable pair held for the message, read as the sink received its stored end. */
interface StoreAtStoredEnd {
    readonly ended: boolean;
    /** Whether the message's receipt row is still held. */
    readonly receipt: boolean;
    readonly endMessageStatus: string | undefined;
    readonly pendingWork: readonly string[];
}

/**
 * A page over IndexedDB whose stored ends are collected, each with the durable pair's state read the moment the sink
 * received it, and with its claims held so no batch runs the message.
 */
function openObservedPage(name: string) {
    const ends: StoredEnd[] = [];
    const storeAtEnds: Promise<StoreAtStoredEnd>[] = [];
    const page = openPageOwner(`${name}-${crypto.randomUUID()}`, NAMESPACE, (event) => {
        if (event.kind === 'message-end-stored') {
            ends.push(event);
            storeAtEnds.push(readStoreAtStoredEnd(page.stores, event.msgId));
        }
    });
    const claims = holdOutboundClaims(page.stores);
    return { page, claims, storedEnds: () => [...ends], storeAtEnds: () => Promise.all(storeAtEnds) };
}

async function readStoreAtStoredEnd(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    msgId: string
): Promise<StoreAtStoredEnd> {
    const [read, endMessage, pendingWork] = await Promise.all([
        stores.admissionStore.readMessageEnd({ msgId, handsOver: false, readsHandOverFloor: false }),
        readEndMessageRow(stores, msgId),
        readPendingOutboundWorkKinds(stores, msgId)
    ]);
    return {
        ended: read.storedMessage?.ended ?? false,
        receipt: read.pendingAck !== undefined,
        endMessageStatus: endMessage?.status,
        pendingWork
    };
}

/** An `end-message` row for the message, written as a page that retained the end would, in the status given. */
async function writeEndMessageRow(
    stores: ALOutboundRuntimeStores<OutboundTestPayload>,
    msgId: string,
    status: EntityStatus
): Promise<void> {
    const entry = computeALOutboundWorkEntry({
        namespace: NAMESPACE,
        effectId: toALOutboundEndMessageEffectId(msgId),
        payload: { kind: 'end-message', msgId, endedReason: 'cancelled', admissionEffectId: null },
        observedAtMs: Date.now(),
        retryAtMs: 0,
        expireAtTimestamp: Date.now() + 30_000
    });
    await stores.workQueue.enqueueIfAbsent({ ...entry, status });
}

function toStoredEnd(msgId: string, endedReason: StoredEnd['endedReason'], landing: StoredEnd['landing']): StoredEnd {
    return { kind: 'message-end-stored', msgId, endedReason, landing };
}

beforeEach(() =>
    onTestFinished(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    })
);

describe('the message-end-stored diagnostic', () => {
    it('states a cancel whose end commit landed, with the stored row already ended', async () => {
        const { page, storedEnds, storeAtEnds } = openObservedPage('committed');
        const message = createOutboundMessage('durable-committed');
        await page.runtime.enqueueIfAbsent(message);

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await page.runtime.dispose();

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'committed')]);
        expect(await storeAtEnds()).toMatchObject([{ ended: true, endMessageStatus: undefined }]);
    });

    it('states a hand-over whose end commit landed, with the stored row already ended', async () => {
        const { page, storedEnds, storeAtEnds } = openObservedPage('handed-over');
        const message = createOutboundMessage('durable-handed-over');
        await page.runtime.enqueueIfAbsent(message);

        await page.runtime.handOver(message.id.msgId);

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'handed-over', 'committed')]);
        expect(await storeAtEnds()).toMatchObject([{ ended: true }]);
    });

    it('states a cancel that completed the retained admission of a message no commit stored', async () => {
        const { page, claims, storedEnds, storeAtEnds } = openObservedPage('retained-admission');
        const message = createOutboundMessage('durable-retained-admission');
        conflictOutboundCommitAttempts(page.stores.admissionStore);
        expect((await page.runtime.enqueueIfAbsent(message)).verdict.kind).toBe('pending');
        await claims.release(page.runtime);

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await page.runtime.dispose();

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'committed')]);
        const [store] = await storeAtEnds();
        expect(store?.ended).toBe(false);
        expect(store?.pendingWork).not.toContain('admit-message');
    });

    it('states a conflicting end once its end-message row is stored, and the commit once its run lands it', async () => {
        const { page, claims, storedEnds, storeAtEnds } = openObservedPage('retained');
        const message = createOutboundMessage('durable-retained');
        await page.runtime.enqueueIfAbsent(message);
        vi.spyOn(page.stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await vi.waitFor(() => expect(storedEnds()).toHaveLength(1));

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'retained')]);
        expect(await storeAtEnds()).toMatchObject([{ ended: false, endMessageStatus: EntityStatus.NEW }]);
        await claims.release(page.runtime);
        await drainOutboundWorkDueNow(page.runtime, page.stores);
        expect(storedEnds()).toEqual([
            toStoredEnd(message.id.msgId, 'cancelled', 'retained'),
            toStoredEnd(message.id.msgId, 'cancelled', 'committed')
        ]);
        expect((await storeAtEnds())[1]).toMatchObject({ ended: true });
    });

    it('states a retained end that names the retained admission a held claim kept it from completing', async () => {
        const { page, storedEnds, storeAtEnds } = openObservedPage('held-admission');
        const message = createOutboundMessage('durable-held-admission');
        conflictOutboundCommitAttempts(page.stores.admissionStore);
        expect((await page.runtime.enqueueIfAbsent(message)).verdict.kind).toBe('pending');

        // The claims stay held, so the end cannot reserve the admission row and retains an end that names it.
        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await vi.waitFor(() => expect(storedEnds()).toHaveLength(1));

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'retained')]);
        const [store] = await storeAtEnds();
        expect(store).toMatchObject({ ended: false, endMessageStatus: EntityStatus.NEW });
        expect(store?.pendingWork).toEqual(['admit-message', 'end-message']);
    });

    it('states nothing for a run whose commit conflicts, until its redelivery lands the end', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const { page, claims, storedEnds } = openObservedPage('run-conflict');
        const message = createOutboundMessage('durable-run-conflict');
        await page.runtime.enqueueIfAbsent(message);
        vi.spyOn(page.stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict').mockResolvedValueOnce('conflict');
        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await vi.waitFor(() => expect(storedEnds()).toHaveLength(1));
        await claims.release(page.runtime);

        await drainOutboundWorkDueNow(page.runtime, page.stores);

        expect((await readEndMessageRow(page.stores, message.id.msgId))?.status).toBe(EntityStatus.RETRY);
        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'retained')]);
        vi.setSystemTime(Date.now() + 10_000);
        await drainOutboundWorkDueNow(page.runtime, page.stores);
        expect(storedEnds()).toEqual([
            toStoredEnd(message.id.msgId, 'cancelled', 'retained'),
            toStoredEnd(message.id.msgId, 'cancelled', 'committed')
        ]);
    });

    // Every carrier's owner ends a cancelled message, so the owner that never held it must not state a stored end.
    it('states nothing for an end that found nothing to end', async () => {
        const { page, storedEnds } = openObservedPage('nothing-to-end');
        const message = createOutboundMessage('durable-never-admitted');

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await page.runtime.dispose();

        expect(storedEnds()).toEqual([]);
    });

    // A memory pair's end does not outlive the page, so it is not a stored end even when its commit lands.
    it('states nothing for an end a volatile lane committed in its memory pair', async () => {
        const { page, storedEnds } = openObservedPage('volatile');
        await page.runtime.ready();
        const message = createOutboundMessage('volatile-ended');
        expect((await page.runtime.enqueueIfAbsent(message)).verdict).toMatchObject({ kind: 'admitted', durable: false });
        const commitBundle = vi.spyOn(page.volatileStores.admissionStore, 'commitBundle');

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await page.runtime.dispose();

        expect(await commitBundle.mock.results[0]?.value).toBe('committed');
        expect(storedEnds()).toEqual([]);
    });

    it('states a hand-over that only deleted the receipt of a row an earlier end already marked', async () => {
        const stores = createDefaultOutboundTestStores();
        const storeAtEnds: Promise<StoreAtStoredEnd>[] = [];
        const ends: StoredEnd[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            queueEngine: new InboxOutboxEngine(),
            planOutgoingMessage: (msg) => ({
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ message: msg.id.msgId }],
                ackTracking: { ...trackOutboundTestAcks(['peer-1']), timeoutMs: 60_000 }
            }),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true }),
            diagnostics: (event) => {
                if (event.kind === 'message-end-stored') {
                    ends.push(event);
                    storeAtEnds.push(readStoreAtStoredEnd(stores, event.msgId));
                }
            }
        });
        holdOutboundClaims(stores);
        const message = createOutboundMessage('durable-receipt-only');
        await runtime.enqueueIfAbsent(message);
        // An earlier end marked the row and kept its receipt, as every terminal end does.
        expect(
            await writeALOutboundMessageEnd(stores.admissionStore, {
                msgId: message.id.msgId,
                endedReason: 'cancelled',
                handOverFloorAtMs: undefined,
                sendControls: { readUnsentHandedOverSendIds: () => new Set() }
            })
        ).toEqual({ kind: 'ended' });

        await runtime.handOver(message.id.msgId);

        expect(ends).toEqual([toStoredEnd(message.id.msgId, 'handed-over', 'committed')]);
        expect(await Promise.all(storeAtEnds)).toMatchObject([{ ended: true, receipt: false }]);
    });

    it.each([EntityStatus.NON_RETRYABLE, EntityStatus.COMPLETED])(
        'states nothing for a conflicting end that finds an end-message row already %s, which it does not write',
        async (status) => {
            const { page, storedEnds } = openObservedPage(`settled-row-${status}`);
            const message = createOutboundMessage(`durable-settled-row-${status}`);
            await page.runtime.enqueueIfAbsent(message);
            await writeEndMessageRow(page.stores, message.id.msgId, status);
            vi.spyOn(page.stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');

            page.runtime.cancel(message.id.msgId, message.id.traceId);
            await page.runtime.dispose();

            expect((await readEndMessageRow(page.stores, message.id.msgId))?.status).toBe(status);
            expect(storedEnds()).toEqual([]);
        }
    );

    it('states nothing for an end-message run that finds its row already ended and no admission to complete', async () => {
        const { page, claims, storedEnds } = openObservedPage('run-already-ended');
        const message = createOutboundMessage('durable-run-already-ended');
        await page.runtime.enqueueIfAbsent(message);
        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await vi.waitFor(() => expect(storedEnds()).toHaveLength(1));
        await writeEndMessageRow(page.stores, message.id.msgId, EntityStatus.NEW);

        await claims.release(page.runtime);
        await drainOutboundWorkDueNow(page.runtime, page.stores);

        expect((await readEndMessageRow(page.stores, message.id.msgId))?.status).toBe(EntityStatus.COMPLETED);
        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'committed')]);
    });

    it('states nothing for an end-message run whose message the store never held', async () => {
        const { page, claims, storedEnds } = openObservedPage('run-absent');
        const msgId = createOutboundMessage('durable-run-absent').id.msgId;
        await writeEndMessageRow(page.stores, msgId, EntityStatus.NEW);

        await claims.release(page.runtime);
        await drainOutboundWorkDueNow(page.runtime, page.stores);

        expect((await readEndMessageRow(page.stores, msgId))?.status).toBe(EntityStatus.COMPLETED);
        expect(storedEnds()).toEqual([]);
    });

    // The checkpoint lane's memory pair is saved later, if at all; its end is not stored when it commits.
    it('states nothing for an end the checkpoint lane committed in its memory pair', async () => {
        const tab = createSessionOutboundTestRuntime(createOutboundTestSession(), createTestDurableWorkOwnership(true));
        await tab.runtime.ready();
        const message = createOutboundMessage('checkpoint-ended');
        expect((await tab.runtime.enqueueIfAbsent(message)).verdict.kind).toBe('admitted');
        const commitBundle = vi.spyOn(tab.checkpointStores.admissionStore, 'commitBundle');

        tab.runtime.cancel(message.id.msgId, message.id.traceId);
        await tab.runtime.dispose();

        expect(await commitBundle.mock.results[0]?.value).toBe('committed');
        expect(tab.readDiagnostics().filter((event) => event.kind === 'message-end-stored')).toEqual([]);
    });
});
