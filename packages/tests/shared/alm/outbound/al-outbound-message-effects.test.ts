import { afterEach, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ALOutboundMessageRuntime,
    ALOutboundRuntimeDiagnosticsEvent
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';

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

type PendingAdmissionAuthorityReader = NonNullable<ALOutboundMessageRuntime.Dependencies<OutboundTestPayload>['readPendingAdmissionAuthority']>;

interface RetainedSend {
    readonly stores: ReturnType<typeof createDefaultOutboundTestStores>;
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
    readonly message: ALMessage;
    readonly release: () => Promise<void>;
}

/** A send from `peer` whose admission every commit attempt loses, so it is retained pending and its claim held. */
async function retainPendingSend(
    peer: OutboundTestPayload['peer'],
    readPendingAdmissionAuthority: PendingAdmissionAuthorityReader
): Promise<RetainedSend> {
    const stores = createDefaultOutboundTestStores();
    loseOutboundCommitAttempts(stores.admissionStore);
    const claims = holdOutboundClaims(stores);
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        diagnostics: (event) => diagnostics.push(event),
        readPendingAdmissionAuthority,
        // The sends are `self`'s: an owner relaying as another peer holds them as its forwards.
        relayForward: { peerId: peer === 'relayed' ? 'relay' : 'self', planRetry: async () => undefined },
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
    return { stores, runtime, diagnostics, message, release: async () => await claims.release(runtime) };
}

function readRelayForwardEnds(
    retained: RetainedSend
): readonly Readonly<{ outcome: string; reason: string; }>[] {
    return retained.diagnostics.flatMap((event) =>
        event.kind === 'relay-forward-not-enqueued' && event.msgId === retained.message.id.msgId
            ? [{ outcome: event.outcome, reason: event.reason }]
            : []
    );
}

it.each(
    [
        ['a relay\'s forward', 'relayed', [{ outcome: 'refused', reason: 'unauthorized' }]],
        ['an own send', 'own', []]
    ] as const
)('%s retained pending whose replay its authority refuses is stated as a relay forward only', async (_name, peer, expected) => {
    const retained = await retainPendingSend(
        peer,
        async () => ({ status: 'rejected', reason: 'The room no longer admits the hop.' })
    );

    await retained.release();
    await runOutboundWorkTask(retained.runtime);

    expect(readRelayForwardEnds(retained)).toEqual(expected);
});

it('a relay\'s forward retained pending whose replayed commit finds it expired is stated as a relay forward', async () => {
    const retained = await retainPendingSend('relayed', async () => ({ status: 'authorized' }));
    // The replay reads the row live; the store's own write finds the deadline passed.
    vi.spyOn(retained.stores.admissionStore, 'commitBundle').mockResolvedValueOnce('expired');

    await retained.release();
    await runOutboundWorkTask(retained.runtime);

    expect(readRelayForwardEnds(retained)).toEqual([{ outcome: 'expired', reason: 'none' }]);
});

it('a relay\'s forward retained pending that expires before its replay is stated as a relay forward', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // The deadline passes between the claim, which still finds the row live, and the replay's own clock read.
    const retained = await retainPendingSend('relayed', async () => {
        vi.setSystemTime(Date.now() + 20_000);
        return { status: 'authorized' };
    });

    await retained.release();
    await runOutboundWorkTask(retained.runtime);

    expect(readRelayForwardEnds(retained)).toEqual([{ outcome: 'expired', reason: 'none' }]);
});
