import type { ControlBarrierResolution } from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import { computeLayoutAgreement } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import type { ControlRecipeBarrierState, ControlRunState } from '../control-service-state.ts';

export interface BarrierResolutionRead {
    readonly run: ControlRunState;
    readonly nowEpochMs: number;
}

export function collectFinishedStartCommands(barriers: readonly ControlRecipeBarrierState[]): ReadonlySet<string> {
    // A failed recipe cannot publish its root result until teardown releases. Its terminal arrival
    // already proves it will never reach a missing prerequisite, even when that barrier opens later.
    const finishedStartCommands = new Set<string>();
    for (const barrier of barriers) {
        if (!barrier.terminal || barrier.issue !== undefined) {
            continue;
        }
        const arrived = new Set(barrier.arrivedAgentIds);
        for (const participant of barrier.participants) {
            if (arrived.has(participant.agentId) && !barrier.lateArrivalIssues[participant.agentId]) {
                finishedStartCommands.add(participant.startCommandId);
            }
        }
    }
    return finishedStartCommands;
}

export function computeControlRecipeBarrierResolution(
    barrier: ControlRecipeBarrierState,
    read: BarrierResolutionRead,
    finishedStartCommands: ReadonlySet<string>
): ControlBarrierResolution | undefined {
    if (barrier.resolution !== undefined) {
        return barrier.resolution;
    }
    const arrived = new Set(barrier.arrivedAgentIds);
    const missing = barrier.participants.filter((participant) => !arrived.has(participant.agentId));
    const layoutRound = barrier.layouts !== undefined;
    const required = layoutRound ? barrier.participants : missing;
    const participantFailed = required.some(({ agentId, startCommandId }) =>
        read.run.results.get(startCommandId)?.ok === false ||
        (!barrier.terminal && finishedStartCommands.has(startCommandId)) ||
        (layoutRound && !read.run.agents.get(agentId)?.connected)
    );
    const expired = read.nowEpochMs >= barrier.openedAtEpochMs + barrier.timeoutMs;
    // Layout observations must still be fresh when the common verdict is issued, even between deadline sweeps.
    const reason = barrier.issue ?? (participantFailed ? 'participant-failed' : undefined) ??
        (expired && (layoutRound || missing.length > 0) ? 'timed-out' : undefined);
    if (reason === undefined && missing.length === 0) {
        const { arrivedAgentIds, layouts } = barrier;
        if (layouts === undefined) {
            return { outcome: 'released', arrivedAgentIds };
        }
        const sessions = layouts.map((layout) => layout.agentId);
        const agreement = computeLayoutAgreement(sessions, layouts);
        return { outcome: 'released', arrivedAgentIds, layoutStatus: agreement.status };
    }
    return reason === undefined ? undefined : {
        outcome: 'failed',
        reason,
        arrivedAgentIds: barrier.arrivedAgentIds,
        missingAgentIds: missing.map((participant) => participant.agentId)
    };
}
