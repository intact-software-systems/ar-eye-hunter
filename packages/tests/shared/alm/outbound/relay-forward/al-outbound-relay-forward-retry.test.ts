import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundDispatchPlan, ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    createDefaultOutboundTestRuntime,
    createOutboundMessage,
    enqueueOutboundOrThrow
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';

/** What the relay's store did with the forward row, in order: `plan` for each origin plan, `planRetry` for each re-send plan. */
type RelayStep = 'plan' | 'planRetry';

interface RelayForwardRow {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly msg: ALMessage;
    readonly steps: RelayStep[];
    readonly planRetry: ReturnType<typeof vi.fn>;
}

/** `self`'s message, forwarded by the relay `c` to its child `d`, whose two-second receipt the relay keeps. */
async function createRelayForwardRow(id: string): Promise<RelayForwardRow> {
    const steps: RelayStep[] = [];
    const planRetry = vi.fn(async (): Promise<ALOutboundDispatchPlan<OutboundTestPayload> | undefined> => {
        steps.push('planRetry');
        return undefined;
    });
    const runtime = createDefaultOutboundTestRuntime({
        recipientAuthentication: { kind: 'carrier' },
        sendPreparedMessage: async () => ({ status: 'sent' as const, submissionAttempted: true }),
        planOutgoingMessage: (msg) => {
            steps.push('plan');
            return {
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
                ackTracking: {
                    enabled: true,
                    timeoutMs: 2_000,
                    maxAttempts: 3,
                    expectedPeerIds: ['d'],
                    nextHopPeerIds: ['d'],
                    mode: 'hop'
                }
            };
        },
        relayForward: { peerId: 'c', planRetry }
    });
    const msg = createOutboundMessage(id);
    await enqueueOutboundOrThrow(runtime, msg);
    return { runtime, msg, steps, planRetry };
}

function toChildNotYetInSync(msg: ALMessage): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'nack-d', ts: Date.now(), senderId: 'd', traceId: 'trace-relay' },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId: 'd',
            toPeerId: 'c',
            logicalRecipientPeerId: 'd',
            originPeerId: 'self',
            reason: 'not-yet-in-sync',
            observedAtEpochMs: Date.now()
        })
    );
}

describe('a relay\'s re-send of the copy it forwarded to a child not yet in sync', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    // The receipt window's own read plans the row once, as every receipt window does; the re-send plans only through
    // the relay forward.
    it('plans the re-send through the relay forward alone, for the NACK and at the receipt window', async () => {
        const row = await createRelayForwardRow('relay-retry-plan');
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const forwarded = row.steps.length;

        expect((await row.runtime.acceptControlMessage(toChildNotYetInSync(row.msg), 'peer')).kind).toBe('committed');
        await vi.advanceTimersByTimeAsync(2_500);

        expect(row.steps.slice(forwarded)).toEqual(['plan', 'planRetry']);
        expect(row.planRetry).toHaveBeenCalledWith(row.msg, ['d']);
    });

    it('states a re-send the relay forward finds no route for', async () => {
        const row = await createRelayForwardRow('relay-retry-no-route');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        await row.runtime.acceptControlMessage(toChildNotYetInSync(row.msg), 'peer');
        await vi.advanceTimersByTimeAsync(2_500);

        expect(warn).toHaveBeenCalledWith(
            `Skipping relay forward re-send of ${row.msg.id.msgId} to d: no route to the unconfirmed children now`
        );
    });
});
