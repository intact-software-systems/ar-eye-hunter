import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_ADMISSION_WORK_STORE_NAME } from '@shared/alm/open-indexed-db-admission-database.ts';
import { toALOutboundAdmissionNamespace, toALOutboundSentMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import { waitForIndexedDbTransaction } from '@shared/persistence/indexed-db-request.ts';

import { createOutboundMessage } from '../outbound-runtime-test-fixture.ts';
import {
    createOutboundTestSession,
    createReceiptlessOutboundTestMessage,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership,
    writeOutboundTestSentRowWithoutFallbackCarrier,
    type OutboundTestSession,
    type SessionOutboundTestRuntime,
    type TestDurableWorkOwnership
} from '../session-outbound-test-runtime.ts';

describe('the sends a reload resumed that hand over to WS (P4)', () => {
    it('reads the stored envelope of a send admitted with a WS fallback once the reloaded page owns the durable work', async () => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('durable-handed-over');
        await admitBeforeReload(session, [message], 'ws');
        const reloaded = openReloaded(session, false);

        const resumed = readResumed(reloaded);
        reloaded.ownership.take();

        const [envelope, ...others] = await resumed;
        expect(others).toEqual([]);
        expect(envelope?.id.msgId).toBe(message.id.msgId);
        expect(envelope?.targets).toEqual(message.targets);
        expect(envelope?.constraints?.expiresAtMs).toBe(message.constraints?.expiresAtMs);
    });

    it('reads no send admitted without a fallback carrier', async () => {
        const session = createOutboundTestSession();
        await admitBeforeReload(session, [createOutboundMessage('durable-rtc-only')], null);
        const reloaded = openReloaded(session, true);

        expect(await readResumed(reloaded)).toEqual([]);
    });

    it('reads no send that already ended before the reload', async () => {
        const session = createOutboundTestSession();
        const ended = createOutboundMessage('durable-ended');
        const kept = createOutboundMessage('durable-kept');
        const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));
        await page.runtime.enqueueAllIfAbsent([ended, kept], 'ws');
        await page.runtime.handOver(ended.id.msgId);
        await page.runtime.dispose();
        const reloaded = openReloaded(session, true);

        const resumed = await readResumed(reloaded);

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([kept.id.msgId]);
    });

    it('reads no receiptless send whose frame went out before the reload', async () => {
        const session = createOutboundTestSession();
        const sentBefore = createReceiptlessOutboundTestMessage('durable-receiptless-sent');
        const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        await page.runtime.enqueueAllIfAbsent([sentBefore], 'ws');
        await vi.waitFor(() => expect(page.sent).toEqual([sentBefore.route.resourceId]));
        await page.runtime.dispose();
        const reloaded = openReloaded(session, true);

        expect(await readResumed(reloaded)).toEqual([]);
    });

    it('reads a receiptless send whose frame the page before the reload never sent', async () => {
        const session = createOutboundTestSession();
        const unsent = createReceiptlessOutboundTestMessage('durable-receiptless-unsent');
        await admitBeforeReload(session, [unsent], 'ws');
        const reloaded = openReloaded(session, true);

        expect((await readResumed(reloaded)).map((envelope) => envelope.id.msgId)).toEqual([unsent.id.msgId]);
    });

    // A stated limit (docs/rallar-alm-limits.md): the listing cannot tell a batch still running elsewhere from one that died.
    it('reads a receiptless send a replaced owner\'s running batch then sends, which nothing on this page settles', async () => {
        const session = createOutboundTestSession();
        const inFlight = createReceiptlessOutboundTestMessage('durable-receiptless-in-flight');
        const sendGate = Promise.withResolvers<void>();
        const replaced = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true), {
            sendGate: sendGate.promise
        });
        await replaced.runtime.enqueueAllIfAbsent([inFlight], 'ws');
        await vi.waitFor(() => expect(replaced.sent).toEqual([inFlight.route.resourceId]));
        const reloaded = openReloaded(session, true);

        const resumed = await readResumed(reloaded);
        sendGate.resolve();

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([inFlight.id.msgId]);
        await vi.waitFor(async () => expect(await readResumed(reloaded)).toEqual([]));
        await reloaded.engine.runOnce();
        expect(reloaded.sent).toEqual([]);
    });

    it('skips and reports a sent row another build wrote, and still reads every other row', async () => {
        const session = createOutboundTestSession();
        const malformed = createOutboundMessage('durable-other-build');
        const good = createOutboundMessage('durable-this-build');
        await admitBeforeReload(session, [malformed, good], 'ws');
        const namespace = toALOutboundAdmissionNamespace(session.namespace);
        await writeOutboundTestSentRowWithoutFallbackCarrier(session, namespace, malformed.id.msgId);
        const reloaded = openReloaded(session, true);

        const resumed = await readResumed(reloaded);

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([good.id.msgId]);
        expect(reloaded.readDiagnostics().filter((event) => event.kind === 'resumed-send-refused')).toEqual([
            expect.objectContaining({ key: toALOutboundSentMessageKey(reloaded.namespace, malformed.id.msgId) })
        ]);
    });

    it('skips and reports a work row another build wrote, and still reads every other row', async () => {
        const session = createOutboundTestSession();
        const malformed = createReceiptlessOutboundTestMessage('durable-other-build-work');
        const good = createReceiptlessOutboundTestMessage('durable-this-build-work');
        await admitBeforeReload(session, [malformed, good], 'ws');
        const rewritten = await writeWorkRowsWithoutMessageReference(session, malformed.id.msgId);
        const reloaded = openReloaded(session, true);

        const resumed = await readResumed(reloaded);

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([good.id.msgId]);
        expect(rewritten).toBeGreaterThan(0);
        expect(reloaded.readDiagnostics().filter((event) => event.kind === 'resumed-send-refused')).toHaveLength(rewritten);
    });

    it('claims no work already due at takeover before the resumed sends have gone to their watcher', async () => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('durable-receipted');
        const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        await page.runtime.enqueueAllIfAbsent([message], 'ws');
        await vi.waitFor(() => expect(page.sent).toEqual([message.route.resourceId]));
        await page.runtime.dispose();
        // The receipt's 100 ms timer is due before the reloaded page takes the durable work.
        await new Promise((resolve) => setTimeout(resolve, 150));
        const reloaded = openReloaded(session, true);

        let claimedBeforeWatch: readonly string[] | undefined;
        await reloaded.runtime.watchResumedFallbacks((resumed) => {
            expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([message.id.msgId]);
            claimedBeforeWatch = readDurableClaims(reloaded);
        });

        expect(claimedBeforeWatch).toEqual([]);
        await vi.waitFor(() => expect(readDurableClaims(reloaded)).toEqual(['ack-timeout']));
    });

    it('reads nothing in a page disposed before it owned the durable work', async () => {
        const session = createOutboundTestSession();
        await admitBeforeReload(session, [createOutboundMessage('durable-unowned')], 'ws');
        const other = openReloaded(session, false);

        const resumed = readResumed(other);
        await other.runtime.dispose();

        expect(await resumed).toEqual([]);
    });
});

/** A reloaded page's runtime, whose durable lane waits for its resumed sends' watch as a browser RTC runtime's does. */
function openReloaded(
    session: OutboundTestSession,
    owned: boolean
): SessionOutboundTestRuntime<TestDurableWorkOwnership> {
    return createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(owned), {
        holdsResumedFallbacks: true
    });
}

/** What the runtime hands its resumed-send watcher, or nothing when it hands it none. */
async function readResumed(runtime: SessionOutboundTestRuntime<ALDurableWorkOwnership>): Promise<readonly ALMessage[]> {
    let watched: readonly ALMessage[] = [];
    await runtime.runtime.watchResumedFallbacks((resumed) => {
        watched = resumed;
    });
    return watched;
}

/** The kind of each durable work row the runtime claimed, in claim order. */
function readDurableClaims(runtime: SessionOutboundTestRuntime<ALDurableWorkOwnership>): readonly string[] {
    return runtime.readDiagnostics().flatMap((event) =>
        event.kind === 'effect-drain' && event.lane === 'durable' ? event.claims.map((claim) => claim.payloadKind) : []
    );
}

/** The page before the reload admits the sends and dies before its work runs them: it never owned the durable work. */
async function admitBeforeReload(
    session: OutboundTestSession,
    messages: readonly ALMessage[],
    fallbackCarrier: 'ws' | null
): Promise<void> {
    const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));
    const results = await page.runtime.enqueueAllIfAbsent(messages, fallbackCarrier);
    expect(results.map((result) => result.verdict.kind)).toEqual(messages.map(() => 'admitted'));
    await page.runtime.dispose();
}

/**
 * Rewrites each work row that sends one message as no build of this pair writes it: its payload names no message.
 * Answers how many rows it rewrote.
 */
async function writeWorkRowsWithoutMessageReference(session: OutboundTestSession, msgId: string): Promise<number> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(session.dbName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        const transaction = db.transaction(AL_ADMISSION_WORK_STORE_NAME, 'readwrite');
        const work = transaction.objectStore(AL_ADMISSION_WORK_STORE_NAME);
        const read = work.getAll();
        let rewritten = 0;
        read.onsuccess = () => {
            for (const row of read.result.filter((stored) => String(stored.resource).includes(msgId))) {
                const resource = JSON.parse(row.resource);
                if (!['send-prepared', 'admit-message'].includes(resource.payload?.kind)) {
                    continue;
                }
                work.put({ ...row, resource: JSON.stringify({ ...resource, payload: { ...resource.payload, message: null } }) });
                rewritten += 1;
            }
        };
        await waitForIndexedDbTransaction(transaction);
        return rewritten;
    }
    finally {
        db.close();
    }
}
