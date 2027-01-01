import { describe, expect, it } from 'vitest';

import { toSenderPolicy } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/to-sender-policy.ts';
import { EDGE_TRIAL_REPAIR_OPTIONS, toEdgeTrialRepair } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/to-edge-trial-repair.ts';

describe('the policy of the sender in the arms of the two ends', () => {
    const toLastTry = (arm: 'ends-joining' | 'ends-only', lastTry: string = EDGE_TRIAL_REPAIR_OPTIONS['last-try'].default) => {
        const defaults = Object.fromEntries(Object.entries(EDGE_TRIAL_REPAIR_OPTIONS).map(([name, option]) => [name, option.default]));
        const repair = toEdgeTrialRepair({ ...defaults as Parameters<typeof toEdgeTrialRepair>[0], 'last-try': lastTry });
        return toSenderPolicy({ arm, ackTimeoutMs: 500, maxResends: 8, repair }).lastTryAfterMs;
    };

    it('ends the tries when `--last-try` says so, and has no such limit when it is left out', () => {
        expect(toLastTry('ends-joining', '1234')).toBe(1_234);
        expect(toLastTry('ends-joining')).toBeUndefined();
        expect(toLastTry('ends-only', '1234')).toBeUndefined();
    });
});
