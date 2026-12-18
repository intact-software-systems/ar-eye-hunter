export const RETIREMENT_MS = 30_000;
export const boundaryModes = ['before', 'after', 'renewed'] as const;
const rotations = ['boundary-0', 'boundary-1', 'boundary-2'] as const;
export type RetryReplayPlan = 'near' | 'fresh' | typeof rotations[number];

export function isRetryReplayPlan(value: string): value is RetryReplayPlan {
    return value === 'near' || value === 'fresh' || rotations.some((plan) => plan === value);
}

export function retryModeForAgent(plan: RetryReplayPlan, agent: string): RetryReplayReport['mode'] {
    if (plan === 'near' || plan === 'fresh') {
        return plan;
    }
    const index = /^controller-(0[1-9]|[1-6]\d|7[0-5])$/.exec(agent);
    if (!index) {
        throw new Error('Expected a numbered 75-agent controller');
    }
    return boundaryModes[(Number(index[1]) - 1 + rotations.indexOf(plan)) % boundaryModes.length]!;
}

export function retryUsesFreshOffer(mode: RetryReplayReport['mode']): boolean {
    return mode === 'fresh' || mode === 'renewed';
}

export function isBoundaryMode(mode: RetryReplayReport['mode']): boolean {
    return mode !== 'near' && mode !== 'fresh';
}

export function boundaryOffsetMs(mode: RetryReplayReport['mode']): number {
    return mode === 'before' ? -400 : 400;
}

export interface RetryReplayHold {
    readonly startedAtEpochMs: number;
    readonly releasedAtEpochMs: number;
    readonly requestedMs: number;
    readonly heldMs: number;
}

export interface RetryReplayReport {
    readonly mode: 'near' | 'fresh' | typeof boundaryModes[number];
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
    if (input.stage === 'offer' && !retryUsesFreshOffer(input.mode)) {
        return 0;
    }
    const answerOffset = isBoundaryMode(input.mode) ? boundaryOffsetMs(input.mode) : 5000;
    const offerOffset = input.mode === 'renewed' ? 150 : 1000;
    const offset = RETIREMENT_MS + (input.stage === 'offer' ? offerOffset : answerOffset);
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
