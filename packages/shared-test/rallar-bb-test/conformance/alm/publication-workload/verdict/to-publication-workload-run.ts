import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeJsonValue } from '../../../../runtime/decode-runtime-result-values.ts';
import type { PublicationWorkloadClockResults } from '../clock/decode-publication-workload-clock-readings.ts';
import { PUBLICATION_WORKLOAD_EXCLUDED_ROLES } from '../compute-publication-workload-excluded-figures.ts';
import { toPublicationWorkloadChurnerCycleCommandIds } from '../create-publication-workload-churner-commands.ts';
import {
    toPublicationWorkloadCommandPrefix,
    type PublicationWorkloadRecipeRole,
    type PublicationWorkloadRoleKind,
    type PublicationWorkloadRoomRecipes
} from '../create-publication-workload-recipes.ts';
import { resolvePublicationWorkloadArrivalRows } from '../decode-publication-workload-arrivals.ts';
import type { PublicationWorkloadChurnerCycleResults } from '../decode-publication-workload-churner-figures.ts';
import type { PublicationWorkloadPublisherResults } from '../decode-publication-workload-publisher-figures.ts';
import type { PublicationWorkloadSubscriberResults } from '../decode-publication-workload-subscriber-figures.ts';
import type { PublicationWorkloadRoomResults, PublicationWorkloadRun } from '../to-publication-workload-figures.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

import {
    resolvePublicationWorkloadResultValue,
    type PublicationWorkloadAgentRun
} from './decode-publication-workload-agent-runs.ts';

/** A subscriber's commands, a churner's among them, carry this prefix; its cycles' ids extend it. */
const SUBSCRIBER_COMMAND_PREFIX = toPublicationWorkloadCommandPrefix('subscriber');
const PUBLISHER_COMMAND_PREFIX = toPublicationWorkloadCommandPrefix('publisher');

/** The publisher's loop, whose count and interval are the point's window. */
export const PUBLICATION_WORKLOAD_FRAMES_COMMAND_ID = `${PUBLISHER_COMMAND_PREFIX}-frames`;

/** Each role's last `stats`, read after its window. */
export const PUBLICATION_WORKLOAD_STATS_COMMAND_IDS: Readonly<Record<PublicationWorkloadRoleKind, string>> = {
    publisher: `${PUBLISHER_COMMAND_PREFIX}-stats`,
    subscriber: `${SUBSCRIBER_COMMAND_PREFIX}-stats`,
    excluded: `${toPublicationWorkloadCommandPrefix('excluded')}-stats`
};

export interface PublicationWorkloadRunSource {
    readonly parameters: PublicationWorkloadParameters;
    /** The rooms of the point's recipes, in the point's order. */
    readonly rooms: readonly PublicationWorkloadRoomRecipes[];
    readonly agentRuns: readonly PublicationWorkloadAgentRun[];
    /** Every row of the recorder's `events.jsonl`. */
    readonly eventRows: readonly ApiJsonValue[];
}

/**
 * The run a figures record is read from. A room's results are those of the agents that ran one of the room's own
 * recipes; a recipe's id holds its room, so no agent's results reach two rooms.
 */
export function toPublicationWorkloadRun(source: PublicationWorkloadRunSource): PublicationWorkloadRun {
    return { parameters: source.parameters, rooms: source.rooms.map((room) => toRoomResults(room, source)) };
}

function toRoomResults(
    room: PublicationWorkloadRoomRecipes,
    source: PublicationWorkloadRunSource
): PublicationWorkloadRoomResults {
    const runsOf = (roles: readonly PublicationWorkloadRecipeRole[]): readonly PublicationWorkloadAgentRun[] =>
        source.agentRuns.filter((run) =>
            room.roles.some((role) => roles.includes(role.role) && role.recipe.recipeId === run.recipeId)
        );
    return {
        group: room.group,
        publishers: runsOf(['publisher', 'joining-publisher']).map((run) => toPublisherResults(run, source)),
        subscribers: runsOf(['subscriber']).map((run) => toSubscriberResults(run, source.eventRows)),
        churners: runsOf(['churning-subscriber']).map((run) => ({
            ...toSubscriberResults(run, source.eventRows),
            cycles: toCycleResults(run, source.parameters)
        })),
        excluded: PUBLICATION_WORKLOAD_EXCLUDED_ROLES.flatMap((role) =>
            runsOf([role]).map((run) => ({ agentId: run.agentId, role, eventRows: source.eventRows }))
        )
    };
}

/** A publisher of a point that measures its lateness gives `events.jsonl` whole: the record reads its page's diagnostics. */
function toPublisherResults(
    run: PublicationWorkloadAgentRun,
    { parameters, eventRows }: PublicationWorkloadRunSource
): PublicationWorkloadPublisherResults {
    return {
        agentId: run.agentId,
        connect: resolvePublicationWorkloadResultValue(run, `${PUBLISHER_COMMAND_PREFIX}-connect`),
        loop: resolvePublicationWorkloadResultValue(run, PUBLICATION_WORKLOAD_FRAMES_COMMAND_ID),
        stats: resolvePublicationWorkloadResultValue(run, PUBLICATION_WORKLOAD_STATS_COMMAND_IDS.publisher),
        lossRelease: resolvePublicationWorkloadResultValue(run, `${PUBLISHER_COMMAND_PREFIX}-loss-release`),
        eventRows: parameters.lateness.kind === 'measured' ? eventRows : undefined,
        clock: toClockResults(run, PUBLISHER_COMMAND_PREFIX)
    };
}

function toSubscriberResults(
    run: PublicationWorkloadAgentRun,
    eventRows: readonly ApiJsonValue[]
): PublicationWorkloadSubscriberResults {
    return {
        agentId: run.agentId,
        received: resolvePublicationWorkloadResultValue(run, `${SUBSCRIBER_COMMAND_PREFIX}-received`),
        arrivals: resolvePublicationWorkloadArrivalRows(eventRows, run.agentId),
        clock: toClockResults(run, SUBSCRIBER_COMMAND_PREFIX)
    };
}

/** A churner's cycles are its cycle results whole: their start and end time the cycle. */
function toCycleResults(
    run: PublicationWorkloadAgentRun,
    { churn }: PublicationWorkloadParameters
): readonly PublicationWorkloadChurnerCycleResults[] {
    if (churn.kind !== 'cycles') {
        return [];
    }
    const resolveResult = (commandId: string): ApiJsonValue | undefined =>
        decodeJsonValue(run.results.find((result) => result.commandId === commandId));
    return Array.from({ length: churn.cycleCount }, (_, index) => {
        const ids = toPublicationWorkloadChurnerCycleCommandIds(SUBSCRIBER_COMMAND_PREFIX, index + 1, churn.of);
        return { leave: resolveResult(ids.leave), rejoin: resolveResult(ids.rejoin), ready: resolveResult(ids.ready) };
    });
}

/** Both absent for a point on its agents' own clocks, whose recipes measure none. */
function toClockResults(run: PublicationWorkloadAgentRun, commandPrefix: string): PublicationWorkloadClockResults {
    return {
        before: resolvePublicationWorkloadResultValue(run, `${commandPrefix}-clock`),
        after: resolvePublicationWorkloadResultValue(run, `${commandPrefix}-clock-after`)
    };
}
