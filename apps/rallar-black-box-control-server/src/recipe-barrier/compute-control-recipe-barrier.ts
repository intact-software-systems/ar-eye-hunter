import { recordRallarTiming, type RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import {
    decodeBarrierArrival,
    type ControlBarrierEnvelope,
    type ControlBarrierFailureReason,
    type ControlBarrierResolution,
    type RallarBlackBoxBarrierArrival
} from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import {
    RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION,
    type ControlEventEnvelope
} from '@shared-test/rallar-bb-test/control-protocol.ts';
import { computeLayoutAgreement } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import { Either } from '@shared/resilience/Either.ts';

import type {
    ControlAgentState,
    ControlDistributedRunState,
    ControlRecipeBarrierParticipant,
    ControlRecipeBarrierState,
    ControlRunState
} from '../control-service-state.ts';

export interface ControlRecipeBarrierArrivalRead {
    readonly run: ControlRunState;
    readonly envelope: ControlEventEnvelope;
    readonly distributedRuns: Iterable<ControlDistributedRunState>;
    readonly nowEpochMs: number;
}

export interface ControlRecipeBarrierDeliveryRead {
    readonly run: ControlRunState;
    readonly agent: ControlAgentState;
    readonly nowEpochMs: number;
}

export interface ControlRecipeBarrierDelivery {
    readonly barriers: readonly ControlRecipeBarrierState[];
    /** The barriers this delivery resolved; every later delivery reuses their resolution. */
    readonly resolved: readonly ControlRecipeBarrierState[];
    readonly envelopes: readonly ControlBarrierEnvelope[];
}

interface DeliveredBarrier {
    readonly barrier: ControlRecipeBarrierState;
    /** Undefined when this agent has nothing new to hear on its current connection. */
    readonly envelope: ControlBarrierEnvelope | undefined;
}

const EVERY_STARTED_AGENT = 'every-started-agent';

/** The barrier one forwarded event opens or joins; undefined when the event is no barrier arrival. */
export function computeControlRecipeBarrierArrival(
    read: ControlRecipeBarrierArrivalRead
): ControlRecipeBarrierState | undefined {
    const arrival = read.envelope.kind === 'event' ? decodeBarrierArrival(read.envelope.payload).right : undefined;
    if (arrival === undefined) {
        return undefined;
    }
    const barrier = read.run.barriers.get(arrival.barrierId) ?? toOpenedBarrier(arrival, read);
    const agentId = read.envelope.agentId;
    if (barrier.arrivedAgentIds.includes(agentId)) {
        return barrier;
    }
    const issue = resolveArrivalIssue(barrier, arrival, agentId);
    const arrived = {
        ...barrier,
        arrivedAgentIds: [...barrier.arrivedAgentIds, agentId],
        layouts: barrier.layouts && arrival.layout ? [...barrier.layouts, arrival.layout] : barrier.layouts,
        lastArrivedAtEpochMs: read.nowEpochMs
    };
    if (barrier.resolution === undefined || issue === undefined) {
        return { ...arrived, issue: barrier.issue ?? issue };
    }
    return { ...arrived, lateArrivalIssues: { ...barrier.lateArrivalIssues, [agentId]: issue } };
}

/** Every barrier with the resolution now due, and the envelopes this agent has not heard on its current connection. */
export function computeControlRecipeBarrierDelivery(
    read: ControlRecipeBarrierDeliveryRead
): ControlRecipeBarrierDelivery {
    const resolved: ControlRecipeBarrierState[] = [];
    const barriers = [...read.run.barriers.values()];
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
    const delivered = barriers.map((barrier) => {
        const resolution = computeControlRecipeBarrierResolution(barrier, read, finishedStartCommands);
        if (resolution === barrier.resolution) {
            return toDeliveredBarrier(barrier, read.agent);
        }
        resolved.push({ ...barrier, resolution });
        return toDeliveredBarrier({ ...barrier, resolution }, read.agent);
    });
    return {
        barriers: delivered.map((entry) => entry.barrier),
        resolved,
        envelopes: delivered.flatMap((entry) => entry.envelope === undefined ? [] : [entry.envelope])
    };
}

/** One timing line per resolved barrier: how long after the last arrival the server resolved it. */
export function recordControlRecipeBarrierResolutionTiming(
    sink: RallarTimingSink | undefined,
    barrier: ControlRecipeBarrierState,
    nowEpochMs: number
): void {
    recordRallarTiming({
        sink,
        event: {
            component: 'rallar-black-box-control',
            operation: 'barrier.resolution',
            details: {
                barrierId: barrier.barrierId,
                outcome: barrier.resolution?.outcome,
                arrivals: barrier.arrivedAgentIds.length,
                participants: barrier.participants.length
            }
        },
        status: barrier.resolution?.outcome === 'released' ? 'ok' : 'error',
        durationMs: nowEpochMs - barrier.lastArrivedAtEpochMs
    });
}

function computeControlRecipeBarrierResolution(
    barrier: ControlRecipeBarrierState,
    read: Pick<ControlRecipeBarrierDeliveryRead, 'run' | 'nowEpochMs'>,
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

function toOpenedBarrier(
    arrival: RallarBlackBoxBarrierArrival,
    read: ControlRecipeBarrierArrivalRead
): ControlRecipeBarrierState {
    const participants = resolveBarrierParticipants(
        resolveStartedDistributedRun(read.distributedRuns, read.run.runId),
        arrival.participants
    );
    return {
        barrierId: arrival.barrierId,
        terminal: arrival.terminal === true,
        timeoutMs: arrival.timeoutMs,
        authoredParticipants: toAuthoredParticipants(arrival.participants),
        participants: participants.right ?? [],
        openedAtEpochMs: read.nowEpochMs,
        arrivedAgentIds: [],
        layouts: arrival.layout === undefined ? undefined : [],
        lastArrivedAtEpochMs: read.nowEpochMs,
        issue: participants.left,
        resolution: undefined,
        lateArrivalIssues: {},
        deliveredConnectionSequences: {}
    };
}

function resolveArrivalIssue(
    barrier: ControlRecipeBarrierState,
    arrival: RallarBlackBoxBarrierArrival,
    agentId: string
): ControlBarrierFailureReason | undefined {
    if (
        barrier.terminal !== (arrival.terminal === true) || barrier.timeoutMs !== arrival.timeoutMs ||
        (barrier.layouts === undefined) !== (arrival.layout === undefined) ||
        barrier.authoredParticipants !== toAuthoredParticipants(arrival.participants)
    ) {
        return 'conflicting-arrival';
    }
    return barrier.participants.some((participant) => participant.agentId === agentId)
        ? undefined
        : 'not-a-participant';
}

/** The latest started distributed run of the control run owns the participant set. */
function resolveStartedDistributedRun(
    distributedRuns: Iterable<ControlDistributedRunState>,
    controlRunId: string
): ControlDistributedRunState | undefined {
    return [...distributedRuns]
        .filter((distributedRun) =>
            distributedRun.controlRunId === controlRunId && distributedRun.startedAtEpochMs !== undefined
        )
        .sort((left, right) => (right.startedAtEpochMs ?? 0) - (left.startedAtEpochMs ?? 0))[0];
}

function resolveBarrierParticipants(
    distributedRun: ControlDistributedRunState | undefined,
    roles: readonly string[] | undefined
): Either<ControlBarrierFailureReason, readonly ControlRecipeBarrierParticipant[]> {
    if (distributedRun === undefined) {
        return Either.ofLeft('no-distributed-run');
    }
    const starts = distributedRun.commandLinks.filter((link) =>
        link.phase === 'start' && (roles === undefined || (link.role !== undefined && roles.includes(link.role)))
    );
    if (roles !== undefined && roles.some((role) => !starts.some((link) => link.role === role))) {
        return Either.ofLeft('unknown-participant-role');
    }
    return Either.ofRight(
        starts
            .filter((link, index) => starts.findIndex((other) => other.agentId === link.agentId) === index)
            .map((link) => ({ agentId: link.agentId, startCommandId: link.commandId }))
    );
}

function toAuthoredParticipants(roles: readonly string[] | undefined): string {
    return roles === undefined ? EVERY_STARTED_AGENT : JSON.stringify([...roles].sort());
}

function toDeliveredBarrier(barrier: ControlRecipeBarrierState, agent: ControlAgentState): DeliveredBarrier {
    const resolution = toAgentResolution(barrier, agent.agentId);
    if (
        resolution === undefined || !barrier.arrivedAgentIds.includes(agent.agentId) ||
        barrier.deliveredConnectionSequences[agent.agentId] === agent.connectionSequence
    ) {
        return { barrier, envelope: undefined };
    }
    return {
        barrier: {
            ...barrier,
            deliveredConnectionSequences: {
                ...barrier.deliveredConnectionSequences,
                [agent.agentId]: agent.connectionSequence
            }
        },
        envelope: {
            kind: 'barrier',
            protocolVersion: RALLAR_BLACK_BOX_CONTROL_PROTOCOL_VERSION,
            runId: agent.runId,
            agentId: agent.agentId,
            barrierId: barrier.barrierId,
            resolution
        }
    };
}

function toAgentResolution(barrier: ControlRecipeBarrierState, agentId: string): ControlBarrierResolution | undefined {
    const lateIssue = barrier.lateArrivalIssues[agentId];
    if (barrier.resolution === undefined || lateIssue === undefined) {
        return barrier.resolution;
    }
    return { outcome: 'failed', reason: lateIssue, arrivedAgentIds: barrier.arrivedAgentIds, missingAgentIds: [] };
}
