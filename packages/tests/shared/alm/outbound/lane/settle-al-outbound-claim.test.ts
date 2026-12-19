import { describe, expect, it } from 'vitest';

import type { ALOutboundCommitConflictCount } from '@shared/alm/outbound/admission/commit-fences/al-outbound-commit-conflicts.ts';
import { settleALOutboundClaim } from '@shared/alm/outbound/lane/settle-al-outbound-claim.ts';
import { ALStorageUnavailableError } from '@shared/alm/storage/al-storage-unavailable.ts';
import type { ALWorkAttemptResult } from '@shared/alm/work/al-work-loop.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { NotReadyException } from '@shared/queuebox/resource-inbox/not-ready-exception.ts';
import { toResourceEntryWithKey } from '@shared/queuebox/ResourceEntry.ts';
import { RetryableConflictError } from '@shared/resilience/try-with-policy.ts';

const CLAIM = {
    entry: toResourceEntryWithKey({ topicId: 'AL_OUTBOUND', resourceId: 'ns', contextId: 'effect' }, 'AL_OUTBOUND', {}),
    attempts: 1,
    leaseUntilMs: 30_000,
    recovered: false
};

async function settle(
    attempt: Promise<ALWorkAttemptResult>,
    timed: boolean,
    readNowMs: () => number = () => 1_000,
    readCommitConflicts: () => readonly ALOutboundCommitConflictCount[] = () => []
) {
    return await settleALOutboundClaim({
        attempt,
        observed: { evidence: undefined, work: { effectId: 'effect-1', payloadKind: 'send-prepared' }, heldSend: undefined },
        claim: CLAIM,
        claimRun: { expedited: true, run: 2 },
        batchIndex: 0,
        capture: undefined,
        readNowMs,
        timed,
        readCommitConflicts
    });
}

it.each([
    { timed: false, clockReadCount: 0, runs: [] },
    {
        timed: true,
        clockReadCount: 2,
        runs: [{
            payloadKind: 'send-prepared',
            effectId: 'effect-1',
            expedited: true,
            run: 2,
            startedAtMs: 1_006,
            durationMs: 6,
            outcome: 'completed',
            retryReason: 'none',
            thrownMessage: 'none',
            commitConflicts: [],
            readyAtMs: null
        }]
    }
])('reads the clock $clockReadCount times for a claim whose timing is wanted: $timed', async ({ timed, clockReadCount, runs }) => {
    // The clock read is itself the requirement: a lane with no diagnostics sink pays for no timing.
    const clockReads: number[] = [];
    const readNowMs = () => {
        clockReads.push(1_000 + 6 * (clockReads.length + 1));
        return clockReads.at(-1)!;
    };

    const settled = await settle(Promise.resolve({ status: 'completed' }), timed, readNowMs);

    expect(settled).toEqual({ kind: 'answered', result: { status: 'completed' }, runs });
    expect(clockReads).toHaveLength(clockReadCount);
});

describe('the reason a claim run states for not completing', () => {
    it.each(
        [
            { answer: { status: 'retry' }, outcome: 'retry', retryReason: 'retry', readyAtMs: null },
            {
                answer: { status: 'not-ready', readyAtMs: 2_000 },
                outcome: 'not-ready',
                retryReason: 'not-ready',
                readyAtMs: 2_000
            },
            { answer: { status: 'non-retryable' }, outcome: 'non-retryable', retryReason: 'none', readyAtMs: null }
        ] as const
    )('states $retryReason for a claim that answered $outcome', async ({ answer, outcome, retryReason, readyAtMs }) => {
        const settled = await settle(Promise.resolve(answer), true);

        expect(settled).toMatchObject({ kind: 'answered', result: answer });
        expect(settled.runs).toMatchObject([{ outcome, retryReason, thrownMessage: 'none', readyAtMs }]);
        // A drain's claims are matched as serialized text, so the field appended last stays last.
        expect(Object.keys(settled.runs[0]!).at(-1)).toBe('readyAtMs');
    });

    it('states a planner still waiting for authority apart from a claim that answered not-ready', async () => {
        const settled = await settle(Promise.reject(new NotReadyException(25, 'Authority is not ready')), true);

        expect(settled).toMatchObject({ kind: 'answered', result: { status: 'not-ready', readyAtMs: 1_025 } });
        expect(settled.runs).toMatchObject([{
            outcome: 'not-ready',
            retryReason: 'awaiting-authority',
            thrownMessage: 'Authority is not ready',
            readyAtMs: 1_025
        }]);
    });

    it.each([
        {
            error: new RetryableConflictError('Outbound repair follow-up hint commit conflict'),
            outcome: 'retry',
            retryReason: 'conflict'
        },
        {
            error: new ALStorageUnavailableError({ cause: 'quota', detail: 'full' }),
            outcome: 'retry',
            retryReason: 'storage-unavailable'
        },
        { error: new Error('carrier read failed'), outcome: 'retry', retryReason: 'error' },
        { error: new NonRetryableException('no canonical message'), outcome: 'non-retryable', retryReason: 'none' }
    ])(
        'states a run that threw $error.name as the $outcome the work loop makes of it, with its message',
        async ({ error, outcome, retryReason }) => {
            const settled = await settle(Promise.reject(error), true);

            expect(settled).toMatchObject({ kind: 'threw', error });
            expect(settled.runs).toMatchObject([{ outcome, retryReason, thrownMessage: error.message, readyAtMs: null }]);
        }
    );

    it('hands back what a claim threw without a run when no timing is wanted', async () => {
        const error = new RetryableConflictError('Outbound ack timeout commit conflict');

        expect(await settle(Promise.reject(error), false)).toEqual({ kind: 'threw', error, runs: [] });
    });
});

describe('the lost writes a claim run states', () => {
    it('states the writes its store lost while the run ran, by write and fence', async () => {
        const readings: (readonly ALOutboundCommitConflictCount[])[] = [
            [{ write: 'bundle', fence: 'message-version', count: 2 }],
            [
                { write: 'bundle', fence: 'message-version', count: 2 },
                { write: 'bundle', fence: 'sender-version', count: 1 },
                { write: 'control-admission', fence: 'observed-work', count: 1 }
            ]
        ];
        const error = new RetryableConflictError('Outbound repair follow-up hint commit conflict');

        const settled = await settle(Promise.reject(error), true, () => 1_000, () => readings.shift()!);

        expect(settled.runs).toMatchObject([{
            retryReason: 'conflict',
            commitConflicts: [
                { write: 'bundle', fence: 'sender-version', count: 1 },
                { write: 'control-admission', fence: 'observed-work', count: 1 }
            ]
        }]);
    });

    it('hands the work loop what a claim answered when a read for its run throws after the answer', async () => {
        // The run is emission only: a diagnostic read that fails drops the run, never turns the answer into a throw.
        let reads = 0;
        const readCommitConflicts = (): readonly ALOutboundCommitConflictCount[] => {
            reads += 1;
            if (reads > 1) {
                throw new Error('lost-write tally unreadable');
            }
            return [];
        };

        const settled = await settle(Promise.resolve({ status: 'completed' }), true, () => 1_000, readCommitConflicts);

        expect(settled).toEqual({ kind: 'answered', result: { status: 'completed' }, runs: [] });
    });

    it('hands the work loop what a claim answered when a read for its run throws before the attempt', async () => {
        const settled = await settle(Promise.resolve({ status: 'completed' }), true, () => {
            throw new Error('clock unreadable');
        });

        expect(settled).toEqual({ kind: 'answered', result: { status: 'completed' }, runs: [] });
    });

    it('hands back what a claim threw when a read for its run throws after the throw', async () => {
        let reads = 0;
        const readCommitConflicts = (): readonly ALOutboundCommitConflictCount[] => {
            reads += 1;
            if (reads > 1) {
                throw new Error('lost-write tally unreadable');
            }
            return [];
        };
        const error = new RetryableConflictError('Outbound repair follow-up hint commit conflict');

        const settled = await settle(Promise.reject(error), true, () => 1_000, readCommitConflicts);

        expect(settled.kind).toBe('threw');
        expect(settled.kind === 'threw' && settled.error).toBe(error);
        expect(settled.runs).toEqual([]);
    });

    it('reads no lost writes for a claim whose timing is not wanted', async () => {
        const settled = await settle(Promise.resolve({ status: 'completed' }), false, () => 1_000, () => {
            throw new Error('An untimed claim reads no lost writes');
        });

        expect(settled.runs).toEqual([]);
    });
});
