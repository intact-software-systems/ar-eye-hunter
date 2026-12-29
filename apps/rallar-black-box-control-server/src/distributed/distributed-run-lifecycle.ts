import type { ControlDistributedRunCommandPhase } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import {
    isDistributedRunTerminalState,
    type RallarBlackBoxDistributedRunRollup
} from '@shared-test/rallar-bb-test/distributed/distributed-run-rollup.ts';

import type { ControlDistributedRunState, ControlRunState } from '../control-service-state.ts';
import { isDistributedAckTimedOut, isDistributedBarrierTimedOut } from './distributed-run-evaluation.ts';
import { toDistributedTargetFailure } from './distributed-run-targeting.ts';

export interface DistributedRunLifecycleInput {
    readonly distributedRun: ControlDistributedRunState;
    readonly run: ControlRunState | undefined;
    readonly nowEpochMs: number;
}

export type DistributedRunNextStep = 'hold' | 'queue-barrier' | 'mark-ready' | 'queue-start';

export type QueuedDistributedPhaseFields = Pick<
    ControlDistributedRunState,
    | 'state'
    | 'stagedAtEpochMs'
    | 'barrierStartedAtEpochMs'
    | 'startedAtEpochMs'
    | 'cancelledAtEpochMs'
    | 'completedAtEpochMs'
    | 'updatedAtEpochMs'
>;

export type UnresolvedDistributedTargetFields = Pick<
    ControlDistributedRunState,
    'state' | 'completedAtEpochMs' | 'updatedAtEpochMs' | 'error'
>;

export type EvaluatedDistributedRunFields = Pick<
    ControlDistributedRunState,
    'state' | 'completedAtEpochMs' | 'updatedAtEpochMs' | 'rollup'
>;

export interface DistributedRunAdvance {
    readonly completesBarrier: boolean;
    readonly next: DistributedRunNextStep;
}

const HOLD: DistributedRunAdvance = { completesBarrier: false, next: 'hold' };

/** The lifecycle fields a distributed run takes once a phase's commands are queued; first phase times are kept. */
export function toQueuedDistributedPhaseFields(
    distributedRun: ControlDistributedRunState,
    phase: ControlDistributedRunCommandPhase,
    nowEpochMs: number
): QueuedDistributedPhaseFields {
    const updatedAtEpochMs = nowEpochMs;
    switch (phase) {
        case 'stage':
            return {
                state: 'waiting-for-ack',
                stagedAtEpochMs: distributedRun.stagedAtEpochMs ?? nowEpochMs,
                updatedAtEpochMs
            };
        case 'barrier':
            return {
                state: 'waiting-for-barrier',
                barrierStartedAtEpochMs: distributedRun.barrierStartedAtEpochMs ?? nowEpochMs,
                updatedAtEpochMs
            };
        case 'start':
            return {
                state: 'running',
                startedAtEpochMs: distributedRun.startedAtEpochMs ?? nowEpochMs,
                updatedAtEpochMs
            };
        case 'cancel':
            return {
                state: 'cancelled',
                cancelledAtEpochMs: nowEpochMs,
                completedAtEpochMs: nowEpochMs,
                updatedAtEpochMs
            };
    }
}

/** The fields a distributed run takes when its targets cannot be resolved; undefined when they can. */
export function toUnresolvedDistributedTargetFields(
    { distributedRun, run, nowEpochMs }: DistributedRunLifecycleInput
): UnresolvedDistributedTargetFields | undefined {
    const error = toDistributedTargetFailure(distributedRun, run);
    return error && { state: 'failed', updatedAtEpochMs: nowEpochMs, completedAtEpochMs: nowEpochMs, error };
}

/** The fields a distributed run takes from an evaluation; only a new state moves its times. */
export function toEvaluatedDistributedRunFields(
    distributedRun: ControlDistributedRunState,
    rollup: RallarBlackBoxDistributedRunRollup,
    nowEpochMs: number
): EvaluatedDistributedRunFields {
    const { completedAtEpochMs, updatedAtEpochMs } = distributedRun;
    if (rollup.state === distributedRun.state) {
        return { state: rollup.state, completedAtEpochMs, updatedAtEpochMs, rollup };
    }
    return {
        state: rollup.state,
        completedAtEpochMs: isDistributedRunTerminalState(rollup.state)
            ? completedAtEpochMs ?? nowEpochMs
            : completedAtEpochMs,
        updatedAtEpochMs: nowEpochMs,
        rollup
    };
}

export function resolveDistributedRunAdvance(input: DistributedRunLifecycleInput): DistributedRunAdvance {
    const { distributedRun, run, nowEpochMs } = input;
    if (distributedRun.state === 'waiting-for-ack') {
        if (
            isDistributedAckTimedOut(distributedRun, nowEpochMs) ||
            !haveTargetsPassedPhase(distributedRun, run, 'stage')
        ) {
            return HOLD;
        }
        return {
            completesBarrier: false,
            next: isBarrierEnabled(distributedRun) ? 'queue-barrier' : resolveReadyStep(distributedRun, nowEpochMs)
        };
    }
    if (distributedRun.state === 'waiting-for-barrier') {
        if (
            isDistributedBarrierTimedOut(distributedRun, nowEpochMs) ||
            !haveTargetsPassedPhase(distributedRun, run, 'barrier')
        ) {
            return HOLD;
        }
        return { completesBarrier: true, next: resolveReadyStep(distributedRun, nowEpochMs) };
    }
    return distributedRun.state === 'ready' && isAutoStartDue(distributedRun, nowEpochMs)
        ? { completesBarrier: false, next: 'queue-start' }
        : HOLD;
}

export function resolveDistributedRunStartStep(input: DistributedRunLifecycleInput): DistributedRunNextStep {
    const { distributedRun, run, nowEpochMs } = input;
    const hasStageLinks = distributedRun.commandLinks.some((link) => link.phase === 'stage');
    if (hasStageLinks && !haveTargetsPassedPhase(distributedRun, run, 'stage')) {
        return 'hold';
    }
    if (hasStageLinks && isBarrierEnabled(distributedRun)) {
        if (!distributedRun.commandLinks.some((link) => link.phase === 'barrier')) {
            return 'queue-barrier';
        }
        if (!haveTargetsPassedPhase(distributedRun, run, 'barrier')) {
            return 'hold';
        }
    }
    return isScheduledStartPending(distributedRun, nowEpochMs) ? 'mark-ready' : 'queue-start';
}

function resolveReadyStep(distributedRun: ControlDistributedRunState, nowEpochMs: number): DistributedRunNextStep {
    return isAutoStartDue(distributedRun, nowEpochMs) ? 'queue-start' : 'mark-ready';
}

function haveTargetsPassedPhase(
    distributedRun: ControlDistributedRunState,
    run: ControlRunState | undefined,
    phase: ControlDistributedRunCommandPhase
): boolean {
    if (!run || distributedRun.targetAgentIds.length === 0) {
        return false;
    }
    return distributedRun.targetAgentIds.every((agentId) => {
        const links = distributedRun.commandLinks.filter((link) => link.phase === phase && link.agentId === agentId);
        return links.length > 0 && links.every((link) => run.results.get(link.commandId)?.ok === true);
    });
}

function isBarrierEnabled(distributedRun: ControlDistributedRunState): boolean {
    return distributedRun.manifest.barrier.enabled;
}

function isAutoStartDue(distributedRun: ControlDistributedRunState, nowEpochMs: number): boolean {
    const manifest = distributedRun.manifest;
    return manifest.startMode === 'auto-after-ready' ||
        (manifest.startMode === 'scheduled' && nowEpochMs >= manifest.startDeadlineEpochMs);
}

function isScheduledStartPending(distributedRun: ControlDistributedRunState, nowEpochMs: number): boolean {
    const manifest = distributedRun.manifest;
    return manifest.startMode === 'scheduled' && nowEpochMs < manifest.startDeadlineEpochMs;
}
