import { toErrorSummaryLine } from '@shared/resilience/to-error.ts';

export interface RtcTopologyReplayTurnFailure {
    /** The publisher stream the turn was reading when it failed; null when it failed discovering publishers. */
    readonly publisherStreamId: string | null;
    readonly error: Error;
}

export function writeRtcTopologyReplayTurnFailureLog(failure: RtcTopologyReplayTurnFailure): void {
    const reading = failure.publisherStreamId === null
        ? 'before reading any publisher stream'
        : `reading publisher stream ${failure.publisherStreamId}`;
    console.warn(
        `RTC topology replay turn failed ${reading}; the next turn retries it. ${toErrorSummaryLine(failure.error)}`
    );
}
