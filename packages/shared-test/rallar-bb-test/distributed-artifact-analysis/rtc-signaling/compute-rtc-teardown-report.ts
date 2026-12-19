import {
    computeCheckpointConvergence,
    computeRtcLayoutReport,
    type RtcLayoutReport
} from './compute-rtc-layout-report.ts';
import {
    readRtcTeardownObservations,
    type AgentObservations,
    type RtcTeardownReportInput
} from './read-rtc-teardown-observations.ts';

export interface RtcTeardownReport extends LaneOverlap {
    readonly checkpointConvergence: ReturnType<typeof computeCheckpointConvergence>;
    readonly layout: RtcLayoutReport;
    readonly observedAgents: number;
    readonly expectedAgents: number;
    readonly cleanupAgents: number;
    readonly closedAgents: number;
    readonly outcomesBeforeCloseAgents: number;
    readonly missingCleanupAgents: number;
    readonly outcomesCollectedAgents: number;
    readonly missingOutcomeReleaseAgents: number;
    readonly cleanupBeforeOutcomeReleaseAgents: number;
    readonly closingLayoutAgents: number;
    readonly missingClosingLayoutAgents: number;
    readonly firstCleanupAtEpochMs: number | null;
    readonly firstCleanupAfterLastClosingLayoutMs: number | null;
    readonly openingSendAgents: number;
    readonly closingSendAgents: number;
    readonly closingReceiptAgents: number;
    readonly malformedRows: number;
}

interface LaneOverlap {
    readonly desiredLaneCloses: number;
    readonly desiredLaneClosesAfterPeerCleanup: number;
    readonly unresolvedPeerCleanups: number;
    readonly missingDesiredSnapshots: number;
    readonly affectedClosingSenders: number;
    readonly affectedWithoutClosingSend: number;
}

export async function computeRtcTeardownReport(input: RtcTeardownReportInput): Promise<RtcTeardownReport> {
    const { agents, malformedRows } = await readRtcTeardownObservations(input);
    const { expectedAgents } = input;
    const layouts = agents.flatMap((agent) => agent.closingLayout ?? []);
    const cleanups = agents.flatMap((agent) => agent.cleanup ?? []);
    const complete = agents.length === expectedAgents && layouts.length === expectedAgents &&
        cleanups.length === expectedAgents;
    const outcomesCollectedAgents = agents.filter((agent) => agent.outcome !== undefined).length;
    const missing = (count: number) => Math.max(0, expectedAgents - count);
    const layout = computeRtcLayoutReport(agents, input);
    return {
        layout,
        checkpointConvergence: malformedRows ? 'incomplete' : computeCheckpointConvergence(agents, layout),
        observedAgents: agents.length,
        malformedRows,
        expectedAgents,
        cleanupAgents: cleanups.length,
        closedAgents: agents.filter((agent) => agent.closed !== undefined).length,
        outcomesBeforeCloseAgents: agents.filter((agent) => agent.closed === 'after-release').length,
        missingCleanupAgents: missing(cleanups.length),
        outcomesCollectedAgents,
        missingOutcomeReleaseAgents: missing(outcomesCollectedAgents),
        cleanupBeforeOutcomeReleaseAgents:
            agents.filter((agent) =>
                agent.cleanup !== undefined && agent.outcome !== undefined && agent.cleanup < agent.outcome
            ).length,
        closingLayoutAgents: layouts.length,
        missingClosingLayoutAgents: missing(layouts.length),
        firstCleanupAtEpochMs: cleanups.length === expectedAgents && cleanups.length ? Math.min(...cleanups) : null,
        firstCleanupAfterLastClosingLayoutMs: complete ? Math.min(...cleanups) - Math.max(...layouts) : null,
        openingSendAgents: agents.filter((agent) => completedSend(agent, 'opening')).length,
        closingSendAgents: agents.filter((agent) => completedSend(agent, 'closing')).length,
        closingReceiptAgents: agents.filter((agent) => agent.receipts.length > 0).length,
        ...computeLaneOverlap(agents, Math.min(...layouts))
    };
}

// The convergence recipe sends once after each ready layout. Missing releases cannot establish send phase.
function completedSend(agent: AgentObservations, phase: 'opening' | 'closing') {
    const start = phase === 'opening' ? agent.openingLayout : agent.closingLayout;
    const end = phase === 'opening' ? agent.closingLayout : undefined;
    return start !== undefined &&
        agent.sends.some(({ at, data }) => data.status === 'sent' && at >= start && (end === undefined || at < end));
}

// Same-host clocks only. Strictly earlier cleanup shows temporal overlap, not who initiated a close.
function computeLaneOverlap(agents: readonly AgentObservations[], firstRelease: number): LaneOverlap {
    let desiredLaneCloses = 0;
    let desiredLaneClosesAfterPeerCleanup = 0;
    let unresolvedPeerCleanups = 0;
    let missingDesiredSnapshots = 0;
    let affectedClosingSenders = 0;
    let affectedWithoutClosingSend = 0;
    for (const agent of agents) {
        if (agent.closingLayout === undefined) {
            continue;
        }
        const before = Math.max(...[...agent.desired.keys()].filter((at) => at < firstRelease));
        const desired = agent.desired.get(before);
        if (!desired) {
            missingDesiredSnapshots++;
            continue;
        }
        let affected = false;
        for (const peer of new Set(desired)) {
            const owners = agents.filter((candidate) => candidate.sessions.has(peer));
            const cleanup = owners.length === 1 && owners[0].sessions.size === 1 ? owners[0].cleanup : undefined;
            for (const at of agent.closes.get(peer) ?? []) {
                if (at < firstRelease || at >= agent.closingLayout) {
                    continue;
                }
                affected = true;
                desiredLaneCloses++;
                if (cleanup === undefined) {
                    unresolvedPeerCleanups++;
                }
                else if (cleanup < at) {
                    desiredLaneClosesAfterPeerCleanup++;
                }
            }
        }
        if (affected) {
            if (completedSend(agent, 'closing')) {
                affectedClosingSenders++;
            }
            else {
                affectedWithoutClosingSend++;
            }
        }
    }
    return {
        desiredLaneCloses,
        desiredLaneClosesAfterPeerCleanup,
        unresolvedPeerCleanups,
        missingDesiredSnapshots,
        affectedClosingSenders,
        affectedWithoutClosingSend
    };
}
