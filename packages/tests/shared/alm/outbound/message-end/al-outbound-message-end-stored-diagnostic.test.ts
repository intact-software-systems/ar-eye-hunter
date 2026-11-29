import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    conflictOutboundCommitAttempts,
    createOutboundMessage,
    drainOutboundWorkDueNow,
    holdOutboundClaims
} from '../../outbound-runtime-test-fixture.ts';
import { openPageOwner, readEndMessageRow } from './outbound-page-owner-fixture.ts';

const NAMESPACE = 'message-end-stored';

/** A page over IndexedDB whose diagnostics are collected, with its claims held so no batch runs the message. */
function openObservedPage(name: string) {
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const page = openPageOwner(`${name}-${crypto.randomUUID()}`, NAMESPACE, (event) => events.push(event));
    const claims = holdOutboundClaims(page.stores);
    const storedEnds = () => events.filter((event) => event.kind === 'message-end-stored');
    return { page, claims, storedEnds };
}

function toStoredEnd(msgId: string, endedReason: 'cancelled' | 'handed-over', landing: 'committed' | 'retained') {
    return { kind: 'message-end-stored', msgId, endedReason, landing };
}

beforeEach(() =>
    onTestFinished(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    })
);

describe('the message-end-stored diagnostic', () => {
    it('states a cancel whose end commit landed', async () => {
        const { page, storedEnds } = openObservedPage('committed');
        const message = createOutboundMessage('durable-committed');
        await page.runtime.enqueueIfAbsent(message);

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await page.runtime.dispose();

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'committed')]);
    });

    it('states a hand-over whose end commit landed', async () => {
        const { page, storedEnds } = openObservedPage('handed-over');
        const message = createOutboundMessage('durable-handed-over');
        await page.runtime.enqueueIfAbsent(message);

        await page.runtime.handOver(message.id.msgId);

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'handed-over', 'committed')]);
    });

    it('states a cancel that completed the retained admission of a message no commit stored', async () => {
        const { page, claims, storedEnds } = openObservedPage('retained-admission');
        const message = createOutboundMessage('durable-retained-admission');
        conflictOutboundCommitAttempts(page.stores.admissionStore);
        expect((await page.runtime.enqueueIfAbsent(message)).verdict.kind).toBe('pending');
        await claims.release(page.runtime);

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await page.runtime.dispose();

        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'committed')]);
    });

    it('states a conflicting end once its end-message row is stored, and the commit once its run lands it', async () => {
        const { page, claims, storedEnds } = openObservedPage('retained');
        const message = createOutboundMessage('durable-retained');
        await page.runtime.enqueueIfAbsent(message);
        vi.spyOn(page.stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');

        page.runtime.cancel(message.id.msgId, message.id.traceId);
        await vi.waitFor(() => expect(storedEnds()).toHaveLength(1));

        expect((await readEndMessageRow(page.stores, message.id.msgId))?.status).toBe(EntityStatus.NEW);
        expect(storedEnds()).toEqual([toStoredEnd(message.id.msgId, 'cancelled', 'retained')]);
        await claims.release(page.runtime);
        await drainOutboundWorkDueNow(page.runtime, page.stores);
        expect(storedEnds()).toEqual([
            toStoredEnd(message.id.msgId, 'cancelled', 'retained'),
            toStoredEnd(message.id.msgId, 'cancelled', 'committed')
        ]);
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
});
