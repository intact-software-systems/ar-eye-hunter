interface RetryDelayInput {
    readonly attempt: number;
    readonly baseMsecs: number;
    readonly maxMsecs: number;
    readonly factor: number;
    readonly jitterRatio: number;
    readonly randomUnit: number;
}

export function computeRetryDelayMsecs(delay: RetryDelayInput): number {
    const raw = Math.min(delay.maxMsecs, delay.baseMsecs * Math.pow(delay.factor, Math.max(0, delay.attempt - 1)));
    const jitter = raw * Math.max(0, Math.min(1, delay.jitterRatio));
    const delta = (delay.randomUnit * 2 - 1) * jitter;
    return Math.max(0, Math.round(raw + delta));
}
