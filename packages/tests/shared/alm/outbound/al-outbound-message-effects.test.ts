import { afterEach, expect, it, vi } from 'vitest';

import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    holdOutboundClaims,
    loseOutboundCommitAttempts,
    runOutboundWorkTask
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

it.each(
    [
        ['a relay\'s forward', 'relayed', [{ outcome: 'refused', reason: 'unauthorized' }]],
        ['an own send', 'own', []]
    ] as const
)('%s retained pending whose replay its authority refuses is stated as a relay forward only', async (_name, peer, expected) => {
    const stores = createDefaultOutboundTestStores();
    loseOutboundCommitAttempts(stores.admissionStore);
    const claims = holdOutboundClaims(stores);
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        diagnostics: (event) => diagnostics.push(event),
        readPendingAdmissionAuthority: async () => ({ status: 'rejected', reason: 'The room no longer admits the hop.' }),
        isRelayForward: (prepared: readonly OutboundTestPayload[]) => prepared.some((copy) => copy.peer === 'relayed'),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ peer }]
        }),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const message = createOutboundMessage(`pending-${peer}`, { ttlMs: 10_000 });

    expect((await runtime.enqueueIfAbsent(message)).verdict).toEqual({ kind: 'pending' });
    await claims.release(runtime);
    await runOutboundWorkTask(runtime);

    expect(
        diagnostics.flatMap((event) =>
            event.kind === 'relay-forward-not-enqueued' && event.msgId === message.id.msgId
                ? [{ outcome: event.outcome, reason: event.reason }]
                : []
        )
    ).toEqual(expected);
});
