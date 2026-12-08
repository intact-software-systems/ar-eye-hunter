import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';

import { createOutboundMessage } from '../outbound-runtime-test-fixture.ts';
import {
    createOutboundTestSession,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership,
    type OutboundTestSession,
    type SessionOutboundTestRuntime
} from '../session-outbound-test-runtime.ts';

describe('the sends a reload resumed that hand over to WS (P4)', () => {
    it('reads the stored envelope of a send admitted with a WS fallback once the reloaded page owns the durable work', async () => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('durable-handed-over');
        await admitBeforeReload(session, [message], 'ws');
        const reloaded = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));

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
        const reloaded = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));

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
        const reloaded = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));

        const resumed = await readResumed(reloaded);

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([kept.id.msgId]);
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
        const reloaded = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true), {
            holdsResumedFallbacks: true
        });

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
        const other = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));

        const resumed = readResumed(other);
        await other.runtime.dispose();

        expect(await resumed).toEqual([]);
    });
});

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
