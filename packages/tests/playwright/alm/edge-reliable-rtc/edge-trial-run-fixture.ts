import type { EdgeTrialSendRecord } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import type { EdgeTrialParticipant, EdgeTrialRun } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';

export const TRIAL_STARTED_AT_MS = 100_000;
/** Late enough in the run that nobody who was there at its start had just joined. */
export const TRIAL_SENT_AT_MS = 120_000;

/** A page that was there before the run and stayed to its end, and neither sent nor received. */
export function createTrialParticipant(
    sessionId: string,
    observed: Partial<EdgeTrialParticipant> = {}
): EdgeTrialParticipant {
    return {
        sessionId,
        name: sessionId,
        joinedAtMs: TRIAL_STARTED_AT_MS - 10_000,
        leftAtMs: undefined,
        taskMs: 9_000,
        measuredMs: 90_000,
        consoleErrors: [],
        cache: { requests: 0, misses: 0, lentFrames: 0, doubleRepairs: 0, peakBytes: 0 },
        sends: [],
        receipts: [],
        sentFrames: {},
        webSocket: undefined,
        lostFrames: 0,
        signatures: 0,
        verifications: 0,
        refusals: {},
        resends: 0,
        longestLedgerDelayMs: 0,
        errors: [],
        linkObservation: undefined,
        ...observed
    };
}

export function createTrialSend(observed: Partial<EdgeTrialSendRecord> = {}): EdgeTrialSendRecord {
    return {
        key: 'a-1',
        atMs: TRIAL_SENT_AT_MS,
        audience: ['b', 'c'],
        state: 'acknowledged',
        endedAtMs: TRIAL_SENT_AT_MS + 100,
        missing: [],
        ...observed
    };
}

export function createTrialRun(
    participants: readonly EdgeTrialParticipant[],
    observed: Partial<Omit<EdgeTrialRun, 'participants'>> = {}
): EdgeTrialRun {
    return {
        input: {
            arm: 'today',
            seed: 1_020,
            pageCount: 7,
            durationMs: 90_000,
            drainMs: 11_000,
            churnEveryMs: 6_500,
            sendIntervalMs: 1_000,
            payloadBytes: 200,
            ackDelayMs: 250,
            lossShare: 0,
            cacheForgetShare: 0,
            port: 18_091,
            meshMinSize: 16,
            closedLink: undefined,
            apiLogPath: '',
            profilePathPrefix: undefined,
            chromiumPath: undefined
        },
        startedAtMs: TRIAL_STARTED_AT_MS,
        stoppedAtMs: TRIAL_STARTED_AT_MS + 90_000,
        participants,
        hostBusyShare: 0.5,
        closedLink: undefined,
        ...observed
    };
}
