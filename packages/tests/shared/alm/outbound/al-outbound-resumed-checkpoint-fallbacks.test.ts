import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOutboundAdmissionNamespace, toALOutboundSentMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';

import { createOutboundMessage, holdOutboundClaims } from '../outbound-runtime-test-fixture.ts';
import {
    checkpointOutboundTestSendsBeforeReload,
    createOutboundTestSession,
    createReceiptlessOutboundTestMessage,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership,
    writeOutboundTestSentRowWithoutFallbackCarrier,
    type OutboundTestSession,
    type SessionOutboundTestRuntime,
    type TestDurableWorkOwnership
} from '../session-outbound-test-runtime.ts';

describe('the checkpointed sends a reload resumed that hand over to WS (P4)', () => {
    it('restores a checkpointed send\'s sent row with the WS fallback it was admitted with', async () => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('checkpoint-handed-over');
        await checkpointOutboundTestSendsBeforeReload(session, [message], 'ws');
        const reloaded = openReloaded(session, true);
        const held = holdOutboundClaims(reloaded.checkpointStores);

        await reloaded.runtime.ready();

        const restored = await reloaded.checkpointStores.admissionStore.readResumedFallbacks();
        expect(restored.refused).toEqual([]);
        expect(restored.resumed.map((envelope) => envelope.id.msgId)).toEqual([message.id.msgId]);
        await held.release(reloaded.runtime);
    });

    it('reads the restored envelope of a checkpointed send admitted with a WS fallback once the reloaded page owns the work', async () => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('checkpoint-receipted');
        await checkpointOutboundTestSendsBeforeReload(session, [message], 'ws');
        const reloaded = openReloaded(session, false);

        const resumed = readResumed(reloaded);
        reloaded.ownership.take();

        const [envelope, ...others] = await resumed;
        expect(others).toEqual([]);
        expect(envelope?.id.msgId).toBe(message.id.msgId);
        expect(envelope?.targets).toEqual(message.targets);
        expect(envelope?.constraints?.expiresAtMs).toBe(message.constraints?.expiresAtMs);
    });

    it('reads no checkpointed send admitted after the last checkpoint the page before the reload completed', async () => {
        const session = createOutboundTestSession();
        const saved = createOutboundMessage('checkpoint-saved-receipted');
        const unsaved = createOutboundMessage('checkpoint-unsaved-receipted');
        await checkpointOutboundTestSendsBeforeReload(session, [saved], 'ws');
        const dying = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        await dying.runtime.ready();
        holdOutboundClaims(dying.checkpointStores);
        await dying.runtime.enqueueAllIfAbsent([unsaved], 'ws');
        // The page dies before its next checkpoint: the reload restores the checkpoint before it.
        const reloaded = openReloaded(session, true);

        const resumed = await readResumed(reloaded);

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([saved.id.msgId]);
    });

    it('reads no receiptless checkpointed send whose frame went out before the checkpoint', async () => {
        const session = createOutboundTestSession();
        const sentBefore = createReceiptlessOutboundTestMessage('checkpoint-receiptless-sent');
        const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        await page.runtime.enqueueAllIfAbsent([sentBefore], 'ws');
        await vi.waitFor(() => expect(page.sent).toEqual([sentBefore.route.resourceId]));
        page.runtime.flushCheckpoint();
        await vi.waitFor(() => expect(session.checkpointObserver.getCounts().byKind.write).toBe(1));
        await page.runtime.dispose();
        const reloaded = openReloaded(session, true);

        expect(await readResumed(reloaded)).toEqual([]);
        expect(reloaded.sent).toEqual([]);
    });

    it('skips and reports a restored sent row another build wrote, and still reads every other row', async () => {
        const session = createOutboundTestSession();
        const malformed = createOutboundMessage('checkpoint-other-build-receipted');
        const good = createOutboundMessage('checkpoint-this-build-receipted');
        await checkpointOutboundTestSendsBeforeReload(session, [malformed, good], 'ws');
        const namespace = toALOutboundAdmissionNamespace(CHECKPOINT_STORE_ID);
        await writeOutboundTestSentRowWithoutFallbackCarrier(session, namespace, malformed.id.msgId);
        const reloaded = openReloaded(session, true);

        const resumed = await readResumed(reloaded);

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([good.id.msgId]);
        expect(reloaded.readDiagnostics().filter((event) => event.kind === 'resumed-send-refused')).toEqual([
            expect.objectContaining({ key: toALOutboundSentMessageKey(namespace, malformed.id.msgId) })
        ]);
    });

    it('runs a live checkpointed send at once in a held page that does not own the work', async () => {
        const session = createOutboundTestSession();
        const unowned = openReloaded(session, false);
        void readResumed(unowned);

        await unowned.runtime.enqueueAllIfAbsent([createOutboundMessage('checkpoint-live')], 'ws');

        await vi.waitFor(() => expect(unowned.sent).toEqual(['checkpoint-live']));
    });

    it.each([
        { owner: 'owns the work from construction', owned: true },
        { owner: 'takes the work over', owned: false }
    ])('claims no restored work already due before the resumed sends have gone to their watcher, in a page that $owner', async ({ owned }) => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('checkpoint-receipted');
        const page = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        await page.runtime.enqueueAllIfAbsent([message], 'ws');
        await vi.waitFor(() => expect(page.sent).toEqual([message.route.resourceId]));
        page.runtime.flushCheckpoint();
        await vi.waitFor(() => expect(session.checkpointObserver.getCounts().byKind.write).toBe(1));
        await page.runtime.dispose();
        // The receipt's 100 ms timer is due before the reloaded page restores the checkpoint.
        await new Promise((resolve) => setTimeout(resolve, 150));
        const reloaded = openReloaded(session, owned);

        let claimedBeforeWatch: readonly string[] | undefined;
        const watched = reloaded.runtime.watchResumedFallbacks((resumed) => {
            expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([message.id.msgId]);
            claimedBeforeWatch = readCheckpointClaims(reloaded);
        });
        reloaded.ownership.take();
        await watched;

        expect(claimedBeforeWatch).toEqual([]);
        await vi.waitFor(() => expect(readCheckpointClaims(reloaded)).toEqual(['ack-timeout']));
    });
});

/** The checkpoint store the session runtime opens beside its durable store. */
const CHECKPOINT_STORE_ID = 'session-outbound-checkpoint';

/** A reloaded page's runtime, whose durable lane waits for its resumed sends' watch as a browser RTC runtime's does. */
function openReloaded(
    session: OutboundTestSession,
    owned: boolean
): SessionOutboundTestRuntime<TestDurableWorkOwnership> {
    return createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(owned), {
        holdsResumedFallbacks: true
    });
}

/** The kind of each checkpoint work row the runtime claimed, in claim order. */
function readCheckpointClaims(runtime: SessionOutboundTestRuntime<ALDurableWorkOwnership>): readonly string[] {
    return runtime.readDiagnostics().flatMap((event) =>
        event.kind === 'effect-drain' && event.lane === 'checkpoint' ? event.claims.map((claim) => claim.payloadKind) : []
    );
}

/** What the runtime hands its resumed-send watcher, or nothing when it hands it none. */
async function readResumed(runtime: SessionOutboundTestRuntime<ALDurableWorkOwnership>): Promise<readonly ALMessage[]> {
    let watched: readonly ALMessage[] = [];
    await runtime.runtime.watchResumedFallbacks((resumed) => {
        watched = resumed;
    });
    return watched;
}
