import type { RtcSignalingTrace } from '../compute-rtc-signaling-trace.ts';
import { computeRetryReplay, type RetryReplayAnalysis } from './compute-retry-replay.ts';
import { boundaryModes, retryModeForAgent, type RetryReplayPlan } from './retry-replay-report.ts';

export interface BoundaryReplayAnalysis {
    readonly plan: RetryReplayPlan;
    readonly arms: readonly RetryReplayAnalysis[];
}

export function computeRetryFleet(
    trace: RtcSignalingTrace,
    journals: ReadonlyMap<string, string>,
    plan: RetryReplayPlan
): RetryReplayAnalysis | BoundaryReplayAnalysis {
    if (plan === 'near' || plan === 'fresh') {
        return computeRetryReplay(trace, journals, plan);
    }
    const arms = boundaryModes.map((mode) => {
        const assigned = new Map([...journals].filter(([agent]) => retryModeForAgent(plan, agent) === mode));
        return computeRetryReplay(trace, assigned, mode);
    });
    return { plan, arms };
}
