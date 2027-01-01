import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';

import type { EdgeTrialRepairInput } from '../edge-trial-contract.ts';

/** The receipt setting of `--today-receipt`, as a message asks for it. */
export function toReceiptPolicy(
    { timeoutMs, maxAttempts }: NonNullable<EdgeTrialRepairInput['todayReceipt']>
): ALQosPolicyRequest {
    return {
        ack: { algo: 'receiver', opts: { timeoutMs } },
        retry: { algo: 'exp-backoff', opts: { maxAttempts } }
    };
}
