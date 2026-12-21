import { describe, expect, it } from 'vitest';

import type { ReconnectDelayDatabaseSample } from '@shared-test/black-box-runner/reconnect-delay/compute-reconnect-delay-instants.ts';
import {
    computeReconnectDelayRecord,
    type ComputeReconnectDelayRecordInput
} from '@shared-test/black-box-runner/reconnect-delay/compute-reconnect-delay-record.ts';

const IDENTITIES = {
    sessionId: 'session-1',
    oldHolderId: 'holder-a',
    newHolderId: 'holder-b',
    oldGenerationId: 'generation-1',
    newGenerationId: 'generation-2'
};

const CONSTANTS = {
    heartbeatIntervalMs: 10_000,
    leaseDurationMs: 120_000,
    lapseMarginMs: 1_000,
    survivorPollIntervalMs: 5_000,
    databasePollIntervalMs: 25
};

const OLD = { holderId: 'holder-a', generationId: 'generation-1' };
const NEW = { holderId: 'holder-b', generationId: 'generation-2' };

/** The harness reads its clock 2 ms after the database's in every sample. */
function sample(
    databaseEpochMs: number,
    holderGenerations: ReconnectDelayDatabaseSample['holderGenerations'],
    oldHolderLease: ReconnectDelayDatabaseSample['oldHolderLease'] = 'live'
): ReconnectDelayDatabaseSample {
    return {
        databaseEpochMs,
        harnessEpochMs: databaseEpochMs + 2,
        holderGenerations,
        oldHolderLease,
        oldHolderLeaseExpiresAtEpochMs: 121_005
    };
}

function pausedInput(): ComputeReconnectDelayRecordInput {
    return {
        case: 'paused',
        runId: 'run-1',
        constants: CONSTANTS,
        faultOffsetTargetMs: null,
        identities: IDENTITIES,
        samples: [
            sample(10_998, [OLD]),
            sample(11_148, [OLD, NEW]),
            sample(122_000, [OLD, NEW], 'lapsing'),
            sample(122_100, [OLD, NEW], 'lapsed'),
            sample(127_000, [NEW], 'lapsed')
        ],
        harnessEvents: [
            { kind: 'new-socket-requested', atEpochMs: 11_100, closeCode: null },
            { kind: 'new-socket-open', atEpochMs: 11_180, closeCode: null },
            { kind: 'old-socket-closed', atEpochMs: 121_060, closeCode: 1012 }
        ],
        oldProcessEvents: [
            { kind: 'renewal-answered', atEpochMs: 1_010, sentAtEpochMs: 1_000, leaseExpiresAtEpochMs: 121_005 },
            { kind: 'renewal-held', atEpochMs: 11_000 },
            { kind: 'health-shutdown', atEpochMs: 121_000 },
            { kind: 'socket-close', atEpochMs: 121_050, sessionId: 'session-1' }
        ]
    };
}

describe('computeReconnectDelayRecord', () => {
    it('measures a paused holder from the held renewal and models the fenced wait from the confirmed lapse', () => {
        const record = computeReconnectDelayRecord(pausedInput());

        expect(record.databaseClockOffsetMs).toBe(2);
        expect(record.intervals).toEqual({
            reconnectWaitMs: { status: 'measured', ms: 80, from: 'new-socket-requested', to: 'new-socket-open' },
            faultAfterLastRenewalMs: {
                status: 'measured',
                ms: 9_990,
                from: 'old-last-renewal-answered',
                to: 'fault-started'
            },
            newRouteUsableAfterNewCommitMs: {
                status: 'measured',
                ms: 30,
                from: 'new-connect-committed',
                to: 'new-socket-open'
            },
            oldReleasedAfterNewCommitMs: {
                status: 'measured',
                ms: 115_852,
                from: 'new-connect-committed',
                to: 'old-generation-released'
            },
            oldSocketOpenAfterNewCommitMs: {
                status: 'measured',
                ms: 109_900,
                from: 'new-connect-committed',
                to: 'old-process-socket-ended'
            },
            localFailClosedAfterFaultMs: {
                status: 'measured',
                ms: 110_000,
                from: 'fault-started',
                to: 'old-process-shutdown'
            },
            leaseExpiryAfterFaultMs: {
                status: 'measured',
                ms: 110_007,
                from: 'fault-started',
                to: 'old-lease-expiry'
            },
            lapseConfirmedAfterFaultMs: {
                status: 'measured',
                ms: 111_102,
                from: 'fault-started',
                to: 'old-lease-lapse-confirmed'
            },
            oldReleasedAfterFaultMs: {
                status: 'measured',
                ms: 116_002,
                from: 'fault-started',
                to: 'old-generation-released'
            },
            oldClientSocketClosedAfterFaultMs: {
                status: 'measured',
                ms: 110_060,
                from: 'fault-started',
                to: 'old-client-socket-closed'
            },
            shutdownAfterResumeMs: { status: 'not-applicable', reason: 'paused: only a frozen process is resumed' },
            oldClientSocketClosedAfterResumeMs: {
                status: 'not-applicable',
                reason: 'paused: only a frozen process is resumed'
            },
            fencedReconnectWaitMs: {
                status: 'modelled',
                ms: 111_002,
                model: 'modelled from measured new-socket-open + old-lease-lapse-confirmed: a successor activates only after safe expiry'
            },
            configuredWorstFencedWaitMs: {
                status: 'modelled',
                ms: 121_000,
                model: 'modelled from configured lease 120000 ms + lapse margin 1000 ms: a fault just after an answered renewal'
            }
        });
    });

    it('measures a reachable holder against its committed close, which can come before the new commit', () => {
        const record = computeReconnectDelayRecord({
            ...pausedInput(),
            case: 'reachable',
            samples: [sample(10_998, [OLD]), sample(11_148, [OLD, NEW]), sample(11_173, [NEW])],
            harnessEvents: [
                { kind: 'old-socket-close-sent', atEpochMs: 11_090, closeCode: null },
                { kind: 'new-socket-requested', atEpochMs: 11_100, closeCode: null },
                { kind: 'old-socket-closed', atEpochMs: 11_120, closeCode: 1000 },
                { kind: 'new-socket-open', atEpochMs: 11_180, closeCode: null }
            ],
            oldProcessEvents: [{ kind: 'socket-close', atEpochMs: 11_095, sessionId: 'session-1' }]
        });

        expect(record.intervals.oldSocketOpenAfterNewCommitMs).toEqual({
            status: 'measured',
            ms: -55,
            from: 'new-connect-committed',
            to: 'old-process-socket-ended'
        });
        expect(record.intervals.oldReleasedAfterNewCommitMs).toMatchObject({ status: 'measured', ms: 25 });
        expect(record.intervals.localFailClosedAfterFaultMs).toEqual({
            status: 'not-applicable',
            reason: 'reachable: no fault is injected'
        });
        expect(record.intervals.fencedReconnectWaitMs).toEqual({
            status: 'modelled',
            ms: 80,
            model: 'modelled from measured new-socket-open + old-generation-released: a successor activates only after the old close commits'
        });
        expect(record.intervals.configuredWorstFencedWaitMs).toEqual({
            status: 'not-applicable',
            reason: 'reachable: no lease has to run out'
        });
    });

    it('ends a gone holder\'s socket at the kill and names each instant it never observed', () => {
        const record = computeReconnectDelayRecord({
            ...pausedInput(),
            case: 'gone',
            samples: [sample(10_998, [OLD]), sample(11_148, [OLD, NEW])],
            harnessEvents: [
                { kind: 'fault-started', atEpochMs: 11_000, closeCode: null },
                { kind: 'new-socket-requested', atEpochMs: 11_100, closeCode: null },
                { kind: 'new-socket-open', atEpochMs: 11_180, closeCode: null }
            ],
            oldProcessEvents: []
        });

        expect(record.instants['fault-started']).toEqual({
            atEpochMs: 11_000,
            clock: 'harness',
            observedAtEpochMs: 11_000,
            how: 'the harness sent SIGKILL to the old process'
        });
        expect(record.intervals.oldSocketOpenAfterNewCommitMs).toMatchObject({ status: 'measured', ms: -150 });
        expect(record.intervals.localFailClosedAfterFaultMs).toEqual({
            status: 'not-applicable',
            reason: 'gone: the killed process runs no deadline'
        });
        expect(record.intervals.lapseConfirmedAfterFaultMs).toEqual({
            status: 'not-observed',
            reason: 'old-lease-lapse-confirmed was not observed'
        });
        expect(record.intervals.fencedReconnectWaitMs).toEqual({
            status: 'not-observed',
            reason: 'old-lease-lapse-confirmed was not observed'
        });
    });

    it('times a kill from the last renewal the old process saw answered before it, against the targeted offset', () => {
        const record = computeReconnectDelayRecord({
            ...pausedInput(),
            case: 'gone',
            faultOffsetTargetMs: 2_500,
            samples: [sample(10_998, [OLD]), sample(11_148, [OLD, NEW])],
            harnessEvents: [
                { kind: 'fault-started', atEpochMs: 13_520, closeCode: null },
                { kind: 'new-socket-requested', atEpochMs: 13_600, closeCode: null },
                { kind: 'new-socket-open', atEpochMs: 13_680, closeCode: null }
            ],
            oldProcessEvents: [
                { kind: 'renewal-answered', atEpochMs: 1_010, sentAtEpochMs: 1_000, leaseExpiresAtEpochMs: 121_005 },
                { kind: 'renewal-answered', atEpochMs: 11_010, sentAtEpochMs: 11_000, leaseExpiresAtEpochMs: 131_005 }
            ]
        });

        expect(record.faultOffsetTargetMs).toBe(2_500);
        expect(record.instants['old-last-renewal-answered']).toMatchObject({
            atEpochMs: 11_010,
            clock: 'old-process'
        });
        expect(record.intervals.faultAfterLastRenewalMs).toEqual({
            status: 'measured',
            ms: 2_510,
            from: 'old-last-renewal-answered',
            to: 'fault-started'
        });
    });

    it('measures a frozen holder from its SIGSTOP and its fencing from the resume', () => {
        const record = computeReconnectDelayRecord({
            ...pausedInput(),
            case: 'frozen',
            harnessEvents: [
                { kind: 'fault-started', atEpochMs: 11_000, closeCode: null },
                { kind: 'new-socket-requested', atEpochMs: 11_100, closeCode: null },
                { kind: 'new-socket-open', atEpochMs: 11_180, closeCode: null },
                { kind: 'old-process-resumed', atEpochMs: 130_000, closeCode: null },
                { kind: 'old-socket-closed', atEpochMs: 130_090, closeCode: 1012 }
            ],
            oldProcessEvents: [
                { kind: 'renewal-answered', atEpochMs: 1_010, sentAtEpochMs: 1_000, leaseExpiresAtEpochMs: 121_005 },
                { kind: 'health-shutdown', atEpochMs: 130_040 },
                { kind: 'socket-close', atEpochMs: 130_080, sessionId: 'session-1' }
            ]
        });

        expect(record.instants['fault-started']).toMatchObject({
            atEpochMs: 11_000,
            how: 'the harness sent SIGSTOP to the old process'
        });
        expect(record.intervals.faultAfterLastRenewalMs).toMatchObject({ status: 'measured', ms: 9_990 });
        expect(record.intervals.lapseConfirmedAfterFaultMs).toMatchObject({ status: 'measured', ms: 111_102 });
        expect(record.intervals.localFailClosedAfterFaultMs).toMatchObject({ status: 'measured', ms: 119_040 });
        expect(record.intervals.shutdownAfterResumeMs).toEqual({
            status: 'measured',
            ms: 40,
            from: 'old-process-resumed',
            to: 'old-process-shutdown'
        });
        expect(record.intervals.oldClientSocketClosedAfterResumeMs).toEqual({
            status: 'measured',
            ms: 90,
            from: 'old-process-resumed',
            to: 'old-client-socket-closed'
        });
        expect(record.intervals.fencedReconnectWaitMs).toMatchObject({ status: 'modelled', ms: 111_002 });
    });
});
