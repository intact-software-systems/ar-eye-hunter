import { describe, expect, it } from 'vitest';

import {
    computeALOutboundNotYetInSyncRetry,
    type ALOutboundNotYetInSyncRetryRead,
    type ComputeALOutboundNotYetInSyncRetryInput
} from '@shared/alm/outbound/repair-budget/compute-al-outbound-not-yet-in-sync-retry.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

const NOW_MS = 1_000_000;
const TTL_MS = 60_000;

function toRetry(overrides: Partial<ALOutboundNotYetInSyncRetryRead> = {}): ALOutboundNotYetInSyncRetryRead {
    return {
        policy: { maxAttempts: 2, retryDelayMs: 50, expireAtTimestamp: NOW_MS + 30_000 },
        recorded: undefined,
        pending: false,
        ...overrides
    };
}

function compute(input: Partial<ComputeALOutboundNotYetInSyncRetryInput>) {
    return computeALOutboundNotYetInSyncRetry({
        retry: toRetry(),
        msgId: 'message',
        ended: false,
        nowMs: NOW_MS,
        repairAttemptTtlMs: TTL_MS,
        ...input
    });
}

describe('computeALOutboundNotYetInSyncRetry', () => {
    it('owes nothing for a NACK without a retry policy, or for an ended message', () => {
        expect(compute({ retry: undefined })).toEqual({ kind: 'none' });
        expect(compute({ ended: true })).toEqual({ kind: 'none' });
    });

    it('writes no second retry while the recorded one still waits', () => {
        const recorded = { msgId: 'message', attempts: 1, pendingEffectId: 'pending' };
        expect(compute({ retry: toRetry({ recorded, pending: true }) })).toEqual({ kind: 'pending' });
    });

    it('is exhausted once the recorded attempts reach the budget', () => {
        const recorded = { msgId: 'message', attempts: 2, pendingEffectId: 'spent' };
        expect(compute({ retry: toRetry({ recorded }) })).toEqual({ kind: 'exhausted', maxAttempts: 2 });
    });

    it('is exhausted for a message at or past its deadline', () => {
        const policy = { maxAttempts: 2, retryDelayMs: 50, expireAtTimestamp: NOW_MS };
        expect(compute({ retry: toRetry({ policy }) })).toEqual({ kind: 'exhausted', maxAttempts: 2 });
    });

    it('bounds a message that names no deadline by the repair-attempt retention', () => {
        const policy = { maxAttempts: 2, retryDelayMs: 50, expireAtTimestamp: undefined };
        expect(compute({ retry: toRetry({ policy }) })).toMatchObject({
            kind: 'schedule',
            effect: { expireAtTimestamp: undefined },
            recordExpireAtTimestamp: NOW_MS + TTL_MS
        });
        expect(compute({ retry: toRetry({ policy }), repairAttemptTtlMs: 0 })).toEqual({ kind: 'exhausted', maxAttempts: 2 });
    });

    it('schedules the attempt after the recorded one, after the policy delay', () => {
        const recorded = { msgId: 'message', attempts: 1, pendingEffectId: 'done' };
        const effectId = toALOutboundEffectId(['nack-retry', 'message', 'not-yet-in-sync', 2]);
        expect(compute({ retry: toRetry({ recorded }) })).toEqual({
            kind: 'schedule',
            effect: {
                effectId,
                payload: { kind: 'nack-retry', msgId: 'message', reason: 'not-yet-in-sync' },
                retryAtMs: NOW_MS + 50,
                expireAtTimestamp: NOW_MS + 30_000
            },
            record: { msgId: 'message', attempts: 2, pendingEffectId: effectId },
            recordExpireAtTimestamp: NOW_MS + 30_000
        });
    });
});
