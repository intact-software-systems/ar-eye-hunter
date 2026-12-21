import {
    computeReconnectDelayInstants,
    type ReconnectDelayInstant,
    type ReconnectDelayInstantName,
    type ReconnectDelayInstantsInput
} from './compute-reconnect-delay-instants.ts';
import type { ReconnectProcessEvent } from './decode-reconnect-process-event.ts';

export type ReconnectDelayCase = 'reachable' | 'paused' | 'gone' | 'frozen';

/** Read from the code's own constants and defaults, never changed by the harness. */
export interface ReconnectDelayConstants {
    readonly heartbeatIntervalMs: number;
    readonly leaseDurationMs: number;
    readonly lapseMarginMs: number;
    readonly survivorPollIntervalMs: number;
    /** How often the harness reads the database: the resolution of every database-observed instant. */
    readonly databasePollIntervalMs: number;
}

export interface ComputeReconnectDelayRecordInput extends ReconnectDelayInstantsInput {
    readonly case: ReconnectDelayCase;
    readonly runId: string;
    readonly constants: ReconnectDelayConstants;
    /** How long after an answered renewal the harness aimed to start the fault; null starts it at once. */
    readonly faultOffsetTargetMs: number | null;
    readonly identities: ReconnectDelayInstantsInput['identities'] & Readonly<{ sessionId: string; }>;
    readonly oldProcessEvents: readonly ReconnectProcessEvent[];
}

/**
 * `measured` spans two observed instants; `modelled` is what fencing would make of measured instants or configured
 * constants, which only a fencing implementation can measure.
 */
export type ReconnectDelayInterval =
    | Readonly<{ status: 'measured'; ms: number; from: ReconnectDelayInstantName; to: ReconnectDelayInstantName; }>
    | Readonly<{ status: 'modelled'; ms: number; model: string; }>
    | Readonly<{ status: 'not-observed' | 'not-applicable'; reason: string; }>;

export interface ReconnectDelayRecord {
    readonly version: 2;
    readonly case: ReconnectDelayCase;
    readonly runId: string;
    readonly constants: ReconnectDelayConstants;
    readonly faultOffsetTargetMs: number | null;
    readonly identities: ComputeReconnectDelayRecordInput['identities'];
    /** Median of harness clock minus database clock over the samples; database instants are shifted by it. */
    readonly databaseClockOffsetMs: number;
    readonly instants: Readonly<Record<ReconnectDelayInstantName, ReconnectDelayInstant | null>>;
    readonly intervals: Readonly<Record<ReconnectDelayIntervalName, ReconnectDelayInterval>>;
}

type ReconnectDelayIntervalName =
    | 'reconnectWaitMs'
    | 'faultAfterLastRenewalMs'
    | 'newRouteUsableAfterNewCommitMs'
    | 'oldReleasedAfterNewCommitMs'
    | 'oldSocketOpenAfterNewCommitMs'
    | 'localFailClosedAfterFaultMs'
    | 'leaseExpiryAfterFaultMs'
    | 'lapseConfirmedAfterFaultMs'
    | 'oldReleasedAfterFaultMs'
    | 'oldClientSocketClosedAfterFaultMs'
    | 'shutdownAfterResumeMs'
    | 'oldClientSocketClosedAfterResumeMs'
    | 'fencedReconnectWaitMs'
    | 'configuredWorstFencedWaitMs';

type Instants = ReconnectDelayRecord['instants'];

export function computeReconnectDelayRecord(input: ComputeReconnectDelayRecordInput): ReconnectDelayRecord {
    const { offsetMs, instants } = computeReconnectDelayInstants(input);
    const span = (from: ReconnectDelayInstantName, to: ReconnectDelayInstantName) => toMeasured(instants, from, to);
    const afterFault = (to: ReconnectDelayInstantName) =>
        input.case === 'reachable' ? NO_FAULT : span('fault-started', to);
    const afterResume = (to: ReconnectDelayInstantName): ReconnectDelayInterval =>
        input.case === 'frozen'
            ? span('old-process-resumed', to)
            : { status: 'not-applicable', reason: `${input.case}: only a frozen process is resumed` };
    return {
        version: 2,
        case: input.case,
        runId: input.runId,
        constants: input.constants,
        faultOffsetTargetMs: input.faultOffsetTargetMs,
        identities: input.identities,
        databaseClockOffsetMs: offsetMs,
        instants,
        intervals: {
            reconnectWaitMs: span('new-socket-requested', 'new-socket-open'),
            faultAfterLastRenewalMs: input.case === 'reachable'
                ? NO_FAULT
                : span('old-last-renewal-answered', 'fault-started'),
            newRouteUsableAfterNewCommitMs: span('new-connect-committed', 'new-socket-open'),
            oldReleasedAfterNewCommitMs: span('new-connect-committed', 'old-generation-released'),
            oldSocketOpenAfterNewCommitMs: span('new-connect-committed', 'old-process-socket-ended'),
            localFailClosedAfterFaultMs: input.case === 'gone'
                ? { status: 'not-applicable', reason: 'gone: the killed process runs no deadline' }
                : afterFault('old-process-shutdown'),
            leaseExpiryAfterFaultMs: afterFault('old-lease-expiry'),
            lapseConfirmedAfterFaultMs: afterFault('old-lease-lapse-confirmed'),
            oldReleasedAfterFaultMs: afterFault('old-generation-released'),
            oldClientSocketClosedAfterFaultMs: afterFault('old-client-socket-closed'),
            shutdownAfterResumeMs: afterResume('old-process-shutdown'),
            oldClientSocketClosedAfterResumeMs: afterResume('old-client-socket-closed'),
            fencedReconnectWaitMs: toFencedReconnectWait(input.case, instants),
            configuredWorstFencedWaitMs: toConfiguredWorstFencedWait(input)
        }
    };
}

const NO_FAULT: ReconnectDelayInterval = { status: 'not-applicable', reason: 'reachable: no fault is injected' };

function toMeasured(
    instants: Instants,
    from: ReconnectDelayInstantName,
    to: ReconnectDelayInstantName
): ReconnectDelayInterval {
    const start = instants[from];
    const end = instants[to];
    if (start === null || end === null) {
        return { status: 'not-observed', reason: `${start === null ? from : to} was not observed` };
    }
    return { status: 'measured', ms: end.atEpochMs - start.atEpochMs, from, to };
}

/** The route a fenced successor could use: its own socket open, and the old owner's acknowledgement or safe expiry. */
function toFencedReconnectWait(reconnectCase: ReconnectDelayCase, instants: Instants): ReconnectDelayInterval {
    const gate: ReconnectDelayInstantName = reconnectCase === 'reachable'
        ? 'old-generation-released'
        : 'old-lease-lapse-confirmed';
    const requested = instants['new-socket-requested'];
    const open = instants['new-socket-open'];
    const gateInstant = instants[gate];
    if (requested === null || open === null || gateInstant === null) {
        const unobserved = requested === null ? 'new-socket-requested' : open === null ? 'new-socket-open' : gate;
        return { status: 'not-observed', reason: `${unobserved} was not observed` };
    }
    const reason = reconnectCase === 'reachable'
        ? 'a successor activates only after the old close commits'
        : 'a successor activates only after safe expiry';
    return {
        status: 'modelled',
        ms: Math.max(open.atEpochMs, gateInstant.atEpochMs) - requested.atEpochMs,
        model: `modelled from measured new-socket-open + ${gate}: ${reason}`
    };
}

function toConfiguredWorstFencedWait(input: ComputeReconnectDelayRecordInput): ReconnectDelayInterval {
    if (input.case === 'reachable') {
        return { status: 'not-applicable', reason: 'reachable: no lease has to run out' };
    }
    const { leaseDurationMs, lapseMarginMs } = input.constants;
    return {
        status: 'modelled',
        ms: leaseDurationMs + lapseMarginMs,
        model: `modelled from configured lease ${leaseDurationMs} ms + lapse margin ${lapseMarginMs} ms: ` +
            'a fault just after an answered renewal'
    };
}
