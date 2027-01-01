import type { EdgeTrialPageInput } from '../edge-trial-contract.ts';
import type { EdgeSenderPolicy } from '../ledger/edge-sender-stream.ts';

const MAX_OPEN_MESSAGES = 1_000;

/** Of the arms of the two ends. */
export function toSenderPolicy(
    { arm, ackTimeoutMs, maxResends, repair }: Pick<
        EdgeTrialPageInput,
        'arm' | 'ackTimeoutMs' | 'maxResends' | 'repair'
    >
): EdgeSenderPolicy {
    const shared = { maxResends, maxOpenMessages: MAX_OPEN_MESSAGES };
    if (arm === 'ends-only' || arm === 'ends-and-cache') {
        return {
            ...shared,
            wait: { initialMs: ackTimeoutMs, minMs: ackTimeoutMs, maxMs: ackTimeoutMs },
            refusedRetryMs: undefined,
            handOverAfterMs: undefined,
            lastTryAfterMs: undefined,
            asking: undefined
        };
    }
    const { minWaitMs, maxWaitMs, refusedRetryMs, handOverAfterMs, lastTryAfterMs } = repair;
    return {
        ...shared,
        wait: { initialMs: ackTimeoutMs, minMs: minWaitMs, maxMs: maxWaitMs },
        refusedRetryMs,
        handOverAfterMs,
        lastTryAfterMs,
        asking: arm === 'ends-asking' ? repair.asking : undefined
    };
}
