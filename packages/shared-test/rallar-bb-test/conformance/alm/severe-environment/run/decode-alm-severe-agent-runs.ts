import { Either, EitherCollectors } from '@shared/resilience/Either.ts';

import { decodeRallarBlackBoxTestResult } from '../../../../composite-results.ts';
import { decodeJsonValue, decodeNonBlankText, decodeRecord } from '../../../../runtime/decode-runtime-result-values.ts';
import type { PublicationWorkloadAgentRun } from '../../publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import { PUBLICATION_WORKLOAD_STATS_COMMAND_IDS } from '../../publication-workload/verdict/to-publication-workload-run.ts';
import type { AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';

const COMMAND_RESULT_TOPIC = 'rallar.bb.command.result';
const STATS_COMMAND_IDS: readonly string[] = Object.values(PUBLICATION_WORKLOAD_STATS_COMMAND_IDS);

/** The end of a page's recipe, which its page logs as an event whatever became of the result it then sent. */
export function isAlmSevereRecipeEnd({ topic, payload }: AlmSeverePageEvent): boolean {
    return topic === COMMAND_RESULT_TOPIC && payload.kind === 'recipe.run';
}

/**
 * What each page's recipe left, read from the page's log. The recipe's own result holds every send of the window, and
 * a window of the longest condition makes it larger than one control frame may be: the control server is then sent a
 * failure in its place, while the log states each result by itself. The left names each page whose recipe did not end ok.
 */
export function decodeAlmSevereAgentRuns(
    agentIds: readonly string[],
    events: readonly AlmSeverePageEvent[]
): Either<readonly string[], readonly PublicationWorkloadAgentRun[]> {
    const runs = agentIds.map((agentId) =>
        decodeAgentRun(agentId, events.filter((event) => event.agentId === agentId))
    );
    const issues = EitherCollectors.toListFoldLefts(runs);
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(EitherCollectors.toListFoldRights(runs));
}

function decodeAgentRun(
    agentId: string,
    events: readonly AlmSeverePageEvent[]
): Either<string, PublicationWorkloadAgentRun> {
    const end = events.findLast(isAlmSevereRecipeEnd);
    if (end?.payload.ok !== true) {
        const reason = decodeNonBlankText(decodeRecord(end?.payload.error).message);
        return Either.ofLeft(`the recipe of ${agentId} ${end === undefined ? 'did not end' : `failed: ${reason}`}`);
    }
    const { recipeId, invocation } = decodeRecord(end.payload.value);
    return Either.ofRight({
        agentId,
        recipeId: decodeNonBlankText(recipeId),
        eventHistoryMode: decodeJsonValue(decodeRecord(decodeRecord(invocation).eventHistory).mode),
        results: events
            .filter(({ topic, commandId }) =>
                topic === COMMAND_RESULT_TOPIC && STATS_COMMAND_IDS.includes(String(commandId))
            )
            .flatMap(({ payload }) => decodeRallarBlackBoxTestResult(payload).right ?? [])
    });
}
