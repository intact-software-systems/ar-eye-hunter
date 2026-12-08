import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import { createOutboundMessage } from '../outbound-runtime-test-fixture.ts';
import {
    createOutboundTestSession,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership,
    type OutboundTestSession
} from '../session-outbound-test-runtime.ts';

describe('the sends a reload resumed that hand over to WS (P4)', () => {
    it('reads the stored envelope of a send admitted with a WS fallback once the reloaded page owns the durable work', async () => {
        const session = createOutboundTestSession();
        const message = createOutboundMessage('durable-handed-over');
        await admitBeforeReload(session, [message], 'ws');
        const reloaded = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));

        const resumed = reloaded.runtime.readResumedFallbacks();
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

        expect(await reloaded.runtime.readResumedFallbacks()).toEqual([]);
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

        const resumed = await reloaded.runtime.readResumedFallbacks();

        expect(resumed.map((envelope) => envelope.id.msgId)).toEqual([kept.id.msgId]);
    });

    it('reads nothing in a page disposed before it owned the durable work', async () => {
        const session = createOutboundTestSession();
        await admitBeforeReload(session, [createOutboundMessage('durable-unowned')], 'ws');
        const other = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));

        const resumed = other.runtime.readResumedFallbacks();
        await other.runtime.dispose();

        expect(await resumed).toEqual([]);
    });
});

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
