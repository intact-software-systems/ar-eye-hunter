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
        leftBy: undefined,
        taskMs: 9_000,
        measuredMs: 90_000,
        consoleErrors: [],
        contactedHosts: [],
        cache: {
            gapRequests: 0,
            newNeighbourRequests: 0,
            misses: { 'nothing-missing': 0, 'not-held': 0, 'held-for-others': 0 },
            lentFrames: 0,
            doubleRepairs: 0,
            peakBytes: 0
        },
        sends: [],
        receipts: [],
        sentFrames: {},
        webSocket: undefined,
        serverConnections: [],
        lostFrames: 0,
        signatures: 0,
        verifications: 0,
        refusals: {},
        confirmationRefusals: {},
        resends: [],
        framesSent: [],
        framesArrived: [],
        network: { peerRoundTripsMs: [], serverRoundTripsMs: [], peerConnectionStates: {} },
        longestLedgerDelayMs: 0,
        errors: [],
        settlements: [],
        fullChannels: [],
        narrowResends: undefined,
        edgeDelivery: undefined,
        linkObservation: undefined,
        ...observed
    };
}

export function createTrialSend(observed: Partial<EdgeTrialSendRecord> = {}): EdgeTrialSendRecord {
    return {
        key: 'a-1',
        msgId: 'message-a-1',
        serverMsgId: undefined,
        handedOver: undefined,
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
            condition: 'good',
            seed: 1_020,
            pageCount: 7,
            durationMs: 90_000,
            drainMs: 11_000,
            pairStayMs: 9_000,
            churnEveryMs: 6_500,
            sendIntervalMs: 1_000,
            payloadBytes: 200,
            messagesAtOnce: 1,
            ackDelayMs: 250,
            confirmationTtlMs: 5_000,
            ackTimeoutMs: 2_000,
            maxResends: 3,
            repair: {
                todayReceipt: undefined,
                minWaitMs: 2_000,
                maxWaitMs: 2_000,
                refusedRetryMs: undefined,
                handOverAfterMs: undefined,
                lastTryAfterMs: undefined,
                joiningCountsHeld: false,
                asking: { slowConfirmationMs: 0, gapRandomMs: 0, joinMs: 0 }
            },
            narrowEndsAfterMs: undefined,
            gapWaitMs: 300,
            lossShare: 0,
            cacheForgetShare: 0,
            port: 18_091,
            meshMinSize: 16,
            closedLink: undefined,
            observesLinks: false,
            fullChannelRetryMs: undefined,
            channelLimitBytes: undefined,
            degreeLimit: 5,
            apiLogPath: '',
            profilePathPrefix: undefined,
            chromiumPath: undefined,
            leavesAs: 'closed-context',
            rowsPath: undefined,
            slowStretch: undefined
        },
        startedAtMs: TRIAL_STARTED_AT_MS,
        stoppedAtMs: TRIAL_STARTED_AT_MS + 90_000,
        participants,
        failedJoins: [],
        network: { condition: 'good', stalls: [], stretches: [], bypassIssues: [] },
        hostBusyShare: 0.5,
        load: [],
        slowPage: undefined,
        closedLink: undefined,
        ...observed
    };
}
