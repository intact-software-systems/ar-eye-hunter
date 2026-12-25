import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { AlmSevereRunRecord } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/alm-severe-run-record.ts';
import { decodeAlmSevereRunRecord } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-run-record.ts';
import type { AlmSevereRunEvidence } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import { createAlmSevereStreamRecipes } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-stream-recipes.ts';

import { at, type LoggedEvent, type PageLogs } from './alm-severe-page-log.ts';

const PHASE_LENGTHS = { settledMs: 2000, badMs: 2000, recoveryMs: 2000 };
/** Both publishers' loops were to run this long, which is past the recovery phase. */
const STREAM_WINDOW_MS = 8000;
const LOG_ENDS_AT = 40_000;

/** What the harness would hold of a run whose pages logged these events, in the log's order. */
export function toEvidence(logs: PageLogs, change: Partial<AlmSevereRunEvidence> = {}): AlmSevereRunEvidence {
    return {
        phases: {
            settled: { startsAtEpochMs: at(0), endsAtEpochMs: at(2000) },
            bad: { startsAtEpochMs: at(2000), endsAtEpochMs: at(4000) },
            recovery: { startsAtEpochMs: at(4000), endsAtEpochMs: at(6000) }
        },
        networkReturnedAtEpochMs: at(4000),
        stalls: [],
        agentIds: { publisher: 'publisher', 'joining-publisher': 'joining-publisher', subscriber: 'subscriber' },
        roomReadings: [{ atEpochMs: at(500), answer: Either.ofRight(['session-a', 'session-b', 'session-c']) }],
        linkEstimates: [],
        serverResends: [],
        eventRows: Object.entries(logs).flatMap(([agentId, logged]) => {
            const events = [...logged, ...toRecipeEnd(agentId, logged.length)];
            return events.map((event, index) => toRow(agentId, event, index + 1));
        }),
        ...change
    };
}

export function decodeEvidence(evidence: AlmSevereRunEvidence): Either<readonly string[], AlmSevereRunRecord> {
    const room = createAlmSevereStreamRecipes({
        group: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        carrier: 'ws',
        phaseLengths: PHASE_LENGTHS,
        payloadBytes: 256
    }).fold((issues) => {
        throw new Error(JSON.stringify(issues));
    }, (created) => created);
    return decodeAlmSevereRunRecord({ evidence, room, streamWindowMs: STREAM_WINDOW_MS });
}

function toRow(agentId: string, { at: ms, topic, payload, commandId }: LoggedEvent, ordinal: number): ApiJsonValue {
    return {
        agentId,
        atEpochMs: at(ms),
        value: {
            topic,
            payload,
            ...(commandId === undefined ? {} : { commandId }),
            history: { runtimeId: agentId, generation: 1, ordinal }
        }
    };
}

/** The last two events of a page: its count of the log before it, and its recipe's own end. */
function toRecipeEnd(agentId: string, loggedEvents: number): readonly LoggedEvent[] {
    const toResult = (commandId: string, kind: string, value: ApiJsonObject): LoggedEvent => ({
        at: LOG_ENDS_AT,
        topic: 'rallar.bb.command.result',
        commandId,
        payload: {
            commandId,
            kind,
            status: 'ok',
            ok: true,
            startedAtEpochMs: at(LOG_ENDS_AT),
            endedAtEpochMs: at(LOG_ENDS_AT),
            durationMs: 0,
            value
        }
    });
    return [
        toResult(`publication-workload-${agentId === 'subscriber' ? 'subscriber' : 'publisher'}-stats`, 'stats', {
            eventHistory: {
                runtimeId: agentId,
                generation: 1,
                totalEvents: loggedEvents,
                evictedEvents: 0,
                policy: { mode: 'full' },
                capture: { status: 'continuous', start: { runtimeId: agentId, generation: 1, ordinal: 1 } }
            }
        }),
        toResult('start', 'recipe.run', {
            recipeId: `publication-workload-room-1-${agentId}`,
            invocation: { eventHistory: { mode: 'full' } }
        })
    ];
}
