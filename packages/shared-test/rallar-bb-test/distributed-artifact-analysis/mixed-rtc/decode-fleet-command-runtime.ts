import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { ControlClientIdentity } from '../../control-protocol.ts';
import type { RallarBlackBoxTestRuntimeStatus } from '../../rallar-black-box-test-contracts.ts';
import { decodeNonBlankText } from '../../runtime/decode-runtime-result-values.ts';
import { validateEventHistoryPolicy, type RallarBlackBoxEventHistory } from '../../runtime/event-history.ts';

import { matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export interface FleetCommandRuntime {
    readonly eventId: string;
    readonly eventOrdinal: number;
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

export function matchesCommandScope(record: JsonComparisonObject, scope: FleetCommandScope): boolean {
    const {
        rootCommandId = scope.rootCommandId,
        replayed = false,
        runId = scope.runId,
        agentId = scope.agentId,
        capture
    } = record;
    return runId === scope.runId && agentId === scope.agentId && replayed === false &&
        rootCommandId === scope.rootCommandId &&
        (capture === undefined ||
            isApiJsonObject(capture) &&
                (capture.rootCommandId === undefined || capture.rootCommandId === scope.rootCommandId)) &&
        matchesFleetRoom(record, { ...mixedRtcRoomScope, groupId: scope.runId });
}

// Event and result ordinals count different things. Only the runtime and generation must agree.
export function decodeFleetCommandRuntime(
    event: JsonComparisonObject,
    capture: JsonValue | undefined,
    scope: FleetCommandScope
): FleetCommandRuntime | undefined {
    const { history, control } = event;
    const eventId = decodeNonBlankText(event.eventId);
    if (
        !eventId || !isNonnegativeInteger(event.atEpochMs) ||
        !isApiJsonObject(history) || !isNonnegativeInteger(history.ordinal) || history.ordinal === 0
    ) {
        return undefined;
    }
    if (
        control !== undefined && (!isApiJsonObject(control) || control.runId !== scope.runId ||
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
        return { eventId, eventOrdinal, runtimeId, generation, assignment: undefined, sequenceKeys };
    }
    if (
        !isApiJsonObject(capture) || capture.rootCommandId !== scope.rootCommandId ||
        capture.runtimeId !== runtimeId || capture.generation !== generation ||
        !isNonnegativeInteger(capture.assignment) || !isNonnegativeInteger(capture.ordinal) || capture.ordinal === 0
    ) {
        return undefined;
    }
    sequenceKeys.push(JSON.stringify(['result', runtimeId, generation, capture.assignment, capture.ordinal]));
    return { eventId, eventOrdinal, runtimeId, generation, assignment: capture.assignment, sequenceKeys };
}

export function matchesFleetCommandRuntime(
    runtime: FleetCommandRuntime,
    reference: FleetCommandRuntime | undefined
): boolean {
    return !reference || (reference.runtimeId === runtime.runtimeId && reference.generation === runtime.generation &&
        (runtime.assignment === undefined || reference.assignment === undefined ||
            runtime.assignment === reference.assignment));
}

export function matchesFleetStats(
    value: JsonComparisonObject,
    runtime: FleetCommandRuntime,
    scope: ControlClientIdentity
): boolean {
    const { counters, eventHistory, resultRetention } = value;
    if (
        !isApiJsonObject(counters) || !isApiJsonObject(eventHistory) || !isApiJsonObject(resultRetention) ||
        !runtimeStatuses.some((status) => status === value.status) ||
        eventHistory.runtimeId !== runtime.runtimeId || eventHistory.generation !== runtime.generation ||
        validateEventHistoryPolicy(eventHistory.policy).length > 0
    ) {
        return false;
    }
    const { countsByKind, capture, totalEvents, retainedEvents, evictedEvents, reconnects } = eventHistory;
    if (
        !isApiJsonObject(countsByKind) || !isNonnegativeInteger(totalEvents) ||
        !isNonnegativeInteger(retainedEvents) || !isNonnegativeInteger(evictedEvents) ||
        !isNonnegativeInteger(reconnects) || reconnects > totalEvents ||
        retainedEvents + evictedEvents !== totalEvents || !isApiJsonObject(capture) ||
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
        !isApiJsonObject(identity) || identity.runId !== scope.runId || identity.agentId !== scope.agentId ||
        !isApiJsonObject(start) || start.runtimeId !== history.runtimeId ||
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
