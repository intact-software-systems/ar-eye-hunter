import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { ControlClientIdentity } from '../../control-protocol.ts';
import type { RallarBlackBoxTestRuntimeStatus } from '../../rallar-black-box-test-contracts.ts';
import { decodeNonBlankText } from '../../runtime/decode-runtime-result-values.ts';
import { validateEventHistoryPolicy, type RallarBlackBoxEventHistory } from '../../runtime/event-history.ts';

import { isJsonObject } from './decode-mixed-rtc-evidence.ts';

export interface FleetCommandRuntime {
    readonly runtimeId: string;
    readonly generation: number;
    readonly assignment: number | undefined;
    readonly sequenceKeys: readonly string[];
}

export interface FleetCommandScope extends ControlClientIdentity {
    readonly rootCommandId: string;
}

const runtimeStatuses: readonly RallarBlackBoxTestRuntimeStatus[] = [
    'idle',
    'configured',
    'loaded',
    'running',
    'completed',
    'failed',
    'cancelled'
];

// Event and result ordinals count different things. Only the runtime and generation must agree.
export function decodeFleetCommandRuntime(
    event: JsonComparisonObject,
    capture: JsonValue | undefined,
    scope: FleetCommandScope
): FleetCommandRuntime | undefined {
    const { history, control } = event;
    if (
        !decodeNonBlankText(event.eventId) || !isNonnegativeInteger(event.atEpochMs) ||
        !isJsonObject(history) || !isNonnegativeInteger(history.ordinal) || history.ordinal === 0
    ) {
        return undefined;
    }
    if (
        control !== undefined && (!isJsonObject(control) || control.runId !== scope.runId ||
            control.agentId !== scope.agentId || control.rootCommandId !== scope.rootCommandId)
    ) {
        return undefined;
    }
    const runtimeId = decodeNonBlankText(history.runtimeId);
    const { generation, ordinal: eventOrdinal } = history;
    if (!runtimeId || !isNonnegativeInteger(generation)) {
        return undefined;
    }
    const sequenceKeys = [JSON.stringify(['event', runtimeId, generation, eventOrdinal])];
    if (capture === undefined) {
        return { runtimeId, generation, assignment: undefined, sequenceKeys };
    }
    if (
        !isJsonObject(capture) || capture.rootCommandId !== scope.rootCommandId ||
        capture.runtimeId !== runtimeId || capture.generation !== generation ||
        !isNonnegativeInteger(capture.assignment) || !isNonnegativeInteger(capture.ordinal) || capture.ordinal === 0
    ) {
        return undefined;
    }
    sequenceKeys.push(JSON.stringify(['result', runtimeId, generation, capture.assignment, capture.ordinal]));
    return { runtimeId, generation, assignment: capture.assignment, sequenceKeys };
}

export function matchesFleetCommandRuntime(
    runtime: FleetCommandRuntime,
    connect: FleetCommandRuntime | undefined,
    sequenceCounts: ReadonlyMap<string, number>
): boolean {
    if (!runtime.sequenceKeys.every((key) => sequenceCounts.get(key) === 1)) {
        return false;
    }
    return !connect || (connect.runtimeId === runtime.runtimeId && connect.generation === runtime.generation &&
        (runtime.assignment === undefined || connect.assignment === undefined ||
            runtime.assignment === connect.assignment));
}

export function matchesFleetStats(
    value: JsonComparisonObject,
    runtime: FleetCommandRuntime,
    scope: ControlClientIdentity
): boolean {
    const { counters, eventHistory, resultRetention } = value;
    if (
        !isJsonObject(counters) || !isJsonObject(eventHistory) || !isJsonObject(resultRetention) ||
        !runtimeStatuses.some((status) => status === value.status) ||
        eventHistory.runtimeId !== runtime.runtimeId || eventHistory.generation !== runtime.generation ||
        validateEventHistoryPolicy(eventHistory.policy).length > 0
    ) {
        return false;
    }
    const { countsByKind, capture, totalEvents, retainedEvents, evictedEvents, reconnects } = eventHistory;
    if (
        !isJsonObject(countsByKind) || !isNonnegativeInteger(totalEvents) ||
        !isNonnegativeInteger(retainedEvents) || !isNonnegativeInteger(evictedEvents) ||
        !isNonnegativeInteger(reconnects) || reconnects > totalEvents ||
        retainedEvents + evictedEvents !== totalEvents || !isJsonObject(capture) ||
        !matchesStatsCapture(capture, scope, { ...runtime, totalEvents })
    ) {
        return false;
    }
    const counts = [
        countsByKind.event,
        countsByKind.diagnostic,
        countsByKind.message,
        countsByKind.stats,
        countsByKind.report,
        countsByKind.result,
        countsByKind.state
    ];
    return counts.every(isNonnegativeInteger) && counts.reduce((sum, count) => sum + count, 0) === totalEvents &&
        isNonnegativeInteger(value.atEpochMs) && isNonnegativeInteger(counters.commands) &&
        isNonnegativeInteger(counters.failures) && isNonnegativeInteger(resultRetention.retainedResults) &&
        isNonnegativeInteger(resultRetention.releasedResults) &&
        (counters.reconnects === undefined || counters.reconnects === reconnects) &&
        counters.events === totalEvents && counters.messages === countsByKind.message &&
        counters.diagnostics === countsByKind.diagnostic;
}

function matchesStatsCapture(
    capture: JsonComparisonObject,
    scope: ControlClientIdentity,
    history: Pick<RallarBlackBoxEventHistory, 'runtimeId' | 'generation' | 'totalEvents'>
): boolean {
    const { status, identity, start, reason } = capture;
    if (status === 'unattached') {
        return identity === undefined && start === undefined && reason === undefined;
    }
    if (
        !isJsonObject(identity) || identity.runId !== scope.runId || identity.agentId !== scope.agentId ||
        !isJsonObject(start) || start.runtimeId !== history.runtimeId ||
        !isNonnegativeInteger(start.generation) || start.generation > history.generation ||
        !isNonnegativeInteger(start.ordinal) || start.ordinal === 0 ||
        (start.generation === history.generation && start.ordinal > history.totalEvents + 1)
    ) {
        return false;
    }
    return status === 'continuous'
        ? reason === undefined
        : status === 'gap' && decodeNonBlankText(reason) !== undefined;
}
