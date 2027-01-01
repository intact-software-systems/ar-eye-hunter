import { isEdgeDeliveryArm } from '../edge-trial-contract.ts';
import { toReceiptPolicy } from '../page/to-receipt-policy.ts';
import { toPageLoads, type PageLoad } from '../run/compute-busiest-page.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/**
 * What the trial's receipt setting adds to each data copy: today's ways send it along with the message, edge delivery
 * keeps it at the sender, and a message with the shipped receipt does not name it.
 */
export function computeReceiptSettingBytes(
    { arm, repair: { todayReceipt } }: Pick<EdgeTrialRun['input'], 'arm' | 'repair'>
): number {
    if (todayReceipt === undefined || isEdgeDeliveryArm(arm) || arm.startsWith('ends-')) {
        return 0;
    }
    // The comma after it in place of its two brackets.
    return JSON.stringify(toReceiptPolicy(todayReceipt)).length - 1;
}

/** Calculated: each page's load as it would have been with the same copies and the shipped receipt. */
export function toPageLoadsWithoutSetting({ input, participants }: EdgeTrialRun): readonly PageLoad[] {
    const bytesPerCopy = computeReceiptSettingBytes(input);
    return toPageLoads(participants).map((load) => ({
        ...load,
        dataBytes: load.dataBytes - load.dataFrames * bytesPerCopy
    }));
}
