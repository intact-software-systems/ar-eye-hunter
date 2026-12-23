import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeControlArtifactOverflowRow } from '../../../../control/control-artifact-overflow.ts';
import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import {
    decodeNonBlankText,
    decodeNonNegativeInteger,
    decodePositiveInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';
import type {
    PublicationWorkloadRoleKind,
    PublicationWorkloadRoomRecipes
} from '../create-publication-workload-recipes.ts';

import {
    resolvePublicationWorkloadResultValue,
    type PublicationWorkloadAgentRun
} from './decode-publication-workload-agent-runs.ts';
import { decodePublicationWorkloadEventPlace } from './resolve-publication-workload-distinct-event-rows.ts';
import { PUBLICATION_WORKLOAD_STATS_COMMAND_IDS } from './to-publication-workload-run.ts';

/** An agent's page, by the log its `stats` counted: the events of one runtime's one generation. */
interface PageLog {
    readonly runtimeId: string;
    readonly generation: number;
    /** The place in the page's log of the first event it forwarded, and of the last one before its `stats`. */
    readonly firstOrdinal: number;
    readonly lastOrdinal: number;
}

/**
 * Whether `events.jsonl` holds every event each agent's page logged until its last `stats`, after its window: a journal
 * short of one cannot show a frame lost. A page numbers its events, and its `stats` counts them, so a row cut from any
 * place before that count is a number the journal lacks. `eventRows` holds each event once.
 */
export function validatePublicationWorkloadEventCapture(
    rooms: readonly PublicationWorkloadRoomRecipes[],
    agentRuns: readonly PublicationWorkloadAgentRun[],
    eventRows: readonly ApiJsonValue[]
): readonly string[] {
    const roles = rooms.flatMap((room) => room.roles);
    return [
        ...validateRecorderOverflow(eventRows),
        ...agentRuns.flatMap((run) => {
            const role = roles.find(({ recipe }) => recipe.recipeId === run.recipeId)?.kind;
            return role === undefined
                ? [`${run.agentId} ran no recipe of the point: it ran ${run.recipeId}`]
                : validatePageCapture(run, role, eventRows);
        })
    ];
}

function validateRecorderOverflow(eventRows: readonly ApiJsonValue[]): readonly string[] {
    return eventRows.flatMap((row) =>
        decodeControlArtifactOverflowRow(row).fold(() => [], ({ value }) => [
            `the control server's recorder dropped ${value.omittedEventRows} event rows and ` +
            `${value.omittedResults} results of the run`
        ])
    );
}

function validatePageCapture(
    run: PublicationWorkloadAgentRun,
    role: PublicationWorkloadRoleKind,
    eventRows: readonly ApiJsonValue[]
): readonly string[] {
    const statsCommandId = PUBLICATION_WORKLOAD_STATS_COMMAND_IDS[role];
    const stats = resolvePublicationWorkloadResultValue(run, statsCommandId);
    if (stats === undefined) {
        return [toNoStatsIssue(run, statsCommandId)];
    }
    const history = decodeRecord(decodeRecord(stats).eventHistory);
    if (
        run.eventHistoryMode !== 'full' || decodeRecord(history.policy).mode !== 'full' || history.evictedEvents !== 0
    ) {
        return [`the page of ${run.agentId} kept no full event history with nothing evicted`];
    }
    const log = decodePageLog(history);
    if (log === undefined) {
        return [`the event capture of ${run.agentId} is not continuous from its start`];
    }
    const missingEvents = computeMissingEventCount(log, run.agentId, eventRows);
    return missingEvents === 0
        ? []
        : [
            `events.jsonl lacks ${missingEvents} of the ${log.lastOrdinal - log.firstOrdinal + 1} events ` +
            `the page of ${run.agentId} logged`
        ];
}

/** A recipe ends at its first failed command, so a page whose recipe failed counted no events. */
function toNoStatsIssue({ agentId, results }: PublicationWorkloadAgentRun, statsCommandId: string): string {
    const failed = results.findLast(({ ok }) => !ok);
    return failed === undefined
        ? `${agentId} left no result of ${statsCommandId}, so its log cannot be shown whole`
        : `the recipe of ${agentId} stopped at ${failed.commandId}, which failed, before its ${statsCommandId}, ` +
            'so its log cannot be shown whole';
}

function decodePageLog(history: RallarBlackBoxTestRecord): PageLog | undefined {
    const capture = decodeRecord(history.capture);
    const start = decodeRecord(capture.start);
    const runtimeId = decodeNonBlankText(history.runtimeId);
    const generation = decodeNonNegativeInteger(history.generation);
    const lastOrdinal = decodePositiveInteger(history.totalEvents);
    // A capture that began in an earlier generation covers this one from its first event.
    const firstOrdinal = start.generation === generation ? decodePositiveInteger(start.ordinal) : 1;
    return capture.status !== 'continuous' || start.runtimeId !== runtimeId || firstOrdinal === undefined ||
            lastOrdinal === undefined || runtimeId === undefined || generation === undefined
        ? undefined
        : { runtimeId, generation, firstOrdinal, lastOrdinal };
}

/** `eventRows` holds each event once. */
function computeMissingEventCount(log: PageLog, agentId: string, eventRows: readonly ApiJsonValue[]): number {
    const recorded = eventRows.filter((row) => {
        const place = decodePublicationWorkloadEventPlace(row);
        return place?.agentId === agentId && place.runtimeId === log.runtimeId && place.generation === log.generation &&
            place.ordinal >= log.firstOrdinal && place.ordinal <= log.lastOrdinal;
    });
    return log.lastOrdinal - log.firstOrdinal + 1 - recorded.length;
}
