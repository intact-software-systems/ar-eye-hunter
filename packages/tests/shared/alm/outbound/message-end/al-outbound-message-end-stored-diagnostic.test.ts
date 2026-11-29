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
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    conflictOutboundCommitAttempts,
    createOutboundMessage,
    drainOutboundWorkDueNow,
    holdOutboundClaims
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';
import { readPendingOutboundWorkKinds } from '../outbound-timeline-test-fixture.ts';
import { openPageOwner, readEndMessageRow } from './outbound-page-owner-fixture.ts';

const NAMESPACE = 'message-end-stored';

type StoredEnd = Extract<ALOutboundRuntimeDiagnosticsEvent, { kind: 'message-end-stored'; }>;

/** What the durable pair held for the message, read as the sink received its stored end. */
interface StoreAtStoredEnd {
    readonly ended: boolean;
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
    const [stored, endMessage, pendingWork] = await Promise.all([
        stores.admissionStore.readStoredMessage(msgId),
        readEndMessageRow(stores, msgId),
        readPendingOutboundWorkKinds(stores, msgId)
    ]);
    return { ended: stored?.ended ?? false, endMessageStatus: endMessage?.status, pendingWork };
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
});
