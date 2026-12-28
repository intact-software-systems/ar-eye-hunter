import { isIdentity } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { MixedQualification } from '../compute-mixed-qualification.ts';
import { computeDurationSummary, type DurationSummary } from '../timing/compute-duration-summary.ts';

export type TrialStop =
    | MixedQualification['stopReason']
    | 'pin'
    | 'deployment'
    | 'capacity'
    | 'workflow'
    | 'run-token'
    | 'acquisition'
    | 'cancelled'
    | 'timeout';

export interface TrialEvidence extends Partial<Omit<MixedQualification, 'stopReason'>> {
    readonly planned: number;
    readonly runId?: string;
    readonly startupMs?: number;
    readonly elapsedMs: number;
    readonly cleanup?: boolean;
    readonly evidenceStopReason?: MixedQualification['stopReason'];
    readonly stopReason: TrialStop;
    readonly passed: boolean;
}

interface TrialRepeatability {
    readonly required: number;
    readonly attempted: number;
    readonly passed: number;
    readonly startupMs: DurationSummary;
    readonly connectionP95Ms: DurationSummary;
    readonly layoutP95Ms: DurationSummary;
    readonly deliveryP95Ms: DurationSummary;
}

type TrialFailure = TrialStop | 'infrastructure' | 'orchestration' | 'layout-skew';

export interface TrialComparison {
    readonly planned: readonly number[];
    readonly attempts: readonly (TrialEvidence & { readonly failure: TrialFailure; })[];
    readonly repeatability: TrialRepeatability;
    readonly passed: boolean;
}

export function computeTrialComparison(
    attempts: readonly TrialEvidence[],
    planned: readonly number[]
): TrialComparison {
    const runs = new Set<string>();
    const results = attempts.map((attempt) => {
        const failure = resolveTrialFailure(attempt, runs);
        if (attempt.runId) {
            runs.add(attempt.runId);
        }
        return { ...attempt, failure };
    });
    const trials = results.filter((attempt) => attempt.planned === 30);
    const successes = trials.filter((trial) => !trial.failure);
    const repeatability = computeRepeatability(trials.length, successes);
    const complete = planned.length === results.length &&
        results.every((result, index) => result.planned === planned[index] && !result.failure);
    return {
        planned,
        attempts: results,
        repeatability,
        passed: complete && repeatability.passed === repeatability.required && trials.length === repeatability.required
    };
}

function computeRepeatability(attempted: number, successes: readonly TrialEvidence[]): TrialRepeatability {
    return {
        required: 3,
        attempted,
        passed: successes.length,
        startupMs: computeDurationSummary(successes.flatMap((trial) => trial.startupMs ?? [])),
        connectionP95Ms: computeDurationSummary(successes.flatMap((trial) => trial.timing?.connectionMs.p95 ?? [])),
        layoutP95Ms: computeDurationSummary(successes.flatMap((trial) => trial.timing?.layoutMs.p95 ?? [])),
        deliveryP95Ms: computeDurationSummary(successes.flatMap((trial) => trial.timing?.deliveryMs.p95 ?? []))
    };
}

function resolveTrialFailure(attempt: TrialEvidence, runs: ReadonlySet<string>): TrialFailure {
    if (attempt.cleanup === false || attempt.runnerCleanup === false) {
        return 'cleanup';
    }
    const reason = attempt.evidenceStopReason ?? attempt.stopReason;
    switch (reason) {
        case 'workflow':
        case 'capacity':
        case 'run-token':
        case 'acquisition':
            return 'infrastructure';
        case 'pin':
        case 'deployment':
        case 'timeout':
        case 'cancelled':
            return 'orchestration';
        case 'controller':
        case 'delivery':
            return attempt.delivery?.sendLayouts?.status === 'skew' ? 'layout-skew' : reason;
        case undefined:
            return attempt.passed && isIdentity(attempt.runId) && !runs.has(attempt.runId) ? undefined : 'evidence';
        default:
            return reason;
    }
}
