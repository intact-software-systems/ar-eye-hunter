import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import { decodeRallarBlackBoxTestResult } from '../../../../composite-results.ts';
import type { ControlDistributedRunCommandLink, ControlDistributedRunSnapshot } from '../../../../control-snapshots.ts';
import type {
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestResult
} from '../../../../rallar-black-box-test-contracts.ts';
import { decodeJsonValue, decodeRecord } from '../../../../runtime/decode-runtime-result-values.ts';

/** What a distributed run left of a point: the run itself and every row of its recorder's two journals. */
export interface PublicationWorkloadEvidence {
    readonly distributedRun: Pick<ControlDistributedRunSnapshot, 'state' | 'commandLinks'>;
    /** `results.jsonl`, whose rows alone keep a recipe's results with their values. */
    readonly resultRows: readonly ApiJsonValue[];
    /** `events.jsonl`: every agent's events together. */
    readonly eventRows: readonly ApiJsonValue[];
}

/** What one agent's recipe left behind: the history it ran under and the result of each of its commands. */
export interface PublicationWorkloadAgentRun {
    readonly agentId: string;
    readonly recipeId: string | undefined;
    readonly eventHistoryMode: ApiJsonValue | undefined;
    readonly results: readonly RallarBlackBoxTestResult[];
}

/**
 * One entry per start command of the run, from the last `results.jsonl` row that answers it. That row keeps the recipe's
 * result whole under `fullResult`; a control run's own snapshot keeps the results without their values. The left names
 * each agent whose row is absent or holds no whole result.
 */
export function decodePublicationWorkloadAgentRuns(
    evidence: Pick<PublicationWorkloadEvidence, 'distributedRun' | 'resultRows'>
): Either<readonly string[], readonly PublicationWorkloadAgentRun[]> {
    const runs = decodeStartedAgents(evidence).map(({ run }) => run);
    const issues = EitherCollectors.toListFoldLefts(runs);
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(EitherCollectors.toListFoldRights(runs));
}

/** One entry per start command of the run: an agent whose row is absent or not whole stands with no results. */
export function resolvePublicationWorkloadStartedAgentRuns(
    evidence: Pick<PublicationWorkloadEvidence, 'distributedRun' | 'resultRows'>
): readonly PublicationWorkloadAgentRun[] {
    return decodeStartedAgents(evidence).map(({ start: { agentId, recipeId }, run }) =>
        run.right ?? { agentId, recipeId, eventHistoryMode: undefined, results: [] }
    );
}

/** Absent when the agent's recipe ran no such command, or its result holds no value. */
export function resolvePublicationWorkloadResultValue(
    run: PublicationWorkloadAgentRun,
    commandId: string
): ApiJsonValue | undefined {
    return decodeJsonValue(run.results.find((result) => result.commandId === commandId)?.value);
}

interface StartedAgent {
    readonly start: ControlDistributedRunCommandLink;
    readonly run: Either<string, PublicationWorkloadAgentRun>;
}

function decodeStartedAgents(
    { distributedRun, resultRows }: Pick<PublicationWorkloadEvidence, 'distributedRun' | 'resultRows'>
): readonly StartedAgent[] {
    const rows = resultRows.map(decodeRecord);
    return distributedRun.commandLinks.filter((link) => link.phase === 'start').map((start) => ({
        start,
        run: decodeAgentRun(
            start,
            rows.findLast((row) => row.agentId === start.agentId && row.commandId === start.commandId)
        )
    }));
}

function decodeAgentRun(
    start: ControlDistributedRunCommandLink,
    row: RallarBlackBoxTestRecord | undefined
): Either<string, PublicationWorkloadAgentRun> {
    if (row === undefined) {
        return Either.ofLeft(`results.jsonl holds no row of ${start.agentId} for its start command ${start.commandId}`);
    }
    const recipeRun = decodeRecord(decodeRecord(row.fullResult).value);
    if (!Array.isArray(recipeRun.results)) {
        return Either.ofLeft(
            `the results.jsonl row of ${start.agentId} for ${start.commandId} keeps no fullResult with its recipe's results`
        );
    }
    return Either.ofRight({
        agentId: start.agentId,
        recipeId: start.recipeId,
        eventHistoryMode: decodeJsonValue(decodeRecord(decodeRecord(recipeRun.invocation).eventHistory).mode),
        results: recipeRun.results.flatMap((result) =>
            decodeRallarBlackBoxTestResult(result).fold(() => [], (decoded) => [decoded])
        )
    });
}
