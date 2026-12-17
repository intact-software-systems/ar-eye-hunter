export interface RetryReplayHold {
    readonly startedAtEpochMs: number;
    readonly releasedAtEpochMs: number;
    readonly requestedMs: number;
    readonly heldMs: number;
}

export interface RetryReplayReport {
    readonly mode: 'near' | 'fresh';
    readonly firstOfferGeneration: number;
    readonly firstAnswerGeneration: number;
    readonly suppressedAtEpochMs: number;
    retryOfferGeneration: number | null;
    retryAnswerGeneration: number | null;
    retryOfferHold: RetryReplayHold | null;
    retryAnswerHold: RetryReplayHold | null;
}

interface HoldInput {
    readonly mode: RetryReplayReport['mode'];
    readonly stage: 'offer' | 'answer';
    readonly firstAnswerGeneration: number;
    readonly startedAtEpochMs: number;
}

export function computeRetryHoldMs(input: HoldInput): number {
    if (input.stage === 'offer' && input.mode === 'near') {
        return 0;
    }
    const offset = input.stage === 'offer' ? 31000 : 35000;
    return Math.max(0, input.firstAnswerGeneration + offset - input.startedAtEpochMs);
}

export function isRetryReplayTarget(
    firstOfferGeneration: number,
    firstAnswerGeneration: number,
    suppressedAtEpochMs: number
): boolean {
    const offset = firstAnswerGeneration - firstOfferGeneration;
    return offset >= 800 && offset <= 4500 && suppressedAtEpochMs >= firstAnswerGeneration &&
        suppressedAtEpochMs - firstOfferGeneration < 25000;
}
