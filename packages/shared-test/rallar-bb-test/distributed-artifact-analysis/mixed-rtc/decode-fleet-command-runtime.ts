import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import type { RallarBlackBoxTestRuntimeStatus } from '../../rallar-black-box-test-contracts.ts';
import {
    decodeNonBlankText,
    decodeNonNegativeInteger
} from '../../runtime/decode-runtime-result-values.ts';
import { validateEventHistoryPolicy } from '../../runtime/event-history.ts';

import { isJsonObject } from './decode-mixed-rtc-evidence.ts';

export interface FleetCommandRuntime {
    readonly runtimeId: string;
    readonly generation: number;
    readonly assignment: number | undefined;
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
    history: JsonValue | undefined,
    capture: JsonValue | undefined,
    rootCommandId: string
): FleetCommandRuntime | undefined {
    if (!isJsonObject(history) || !decodeCount(history.ordinal)) {
        return undefined;
    }
    const runtimeId = decodeNonBlankText(history.runtimeId);
    const generation = decodeCount(history.generation);
    if (!runtimeId || generation === undefined) {
        return undefined;
    }
    if (capture === undefined) {
        return { runtimeId, generation, assignment: undefined };
    }
    if (
        !isJsonObject(capture) || capture.rootCommandId !== rootCommandId ||
        capture.runtimeId !== runtimeId || capture.generation !== generation ||
        !decodeCount(capture.ordinal)
    ) {
        return undefined;
    }
    const assignment = decodeCount(capture.assignment);
    return assignment === undefined ? undefined : { runtimeId, generation, assignment };
}

export function matchesFleetCommandRuntime(connect: FleetCommandRuntime, runtime: FleetCommandRuntime): boolean {
    return connect.runtimeId === runtime.runtimeId && connect.generation === runtime.generation &&
        (runtime.assignment === undefined || connect.assignment === undefined ||
            runtime.assignment === connect.assignment);
}

export function matchesFleetStats(value: JsonComparisonObject, runtime: FleetCommandRuntime): boolean {
    const { counters, eventHistory, resultRetention } = value;
    if (
        !isJsonObject(counters) || !isJsonObject(eventHistory) || !isJsonObject(resultRetention) ||
        !runtimeStatuses.some((status) => status === value.status) ||
        eventHistory.runtimeId !== runtime.runtimeId || eventHistory.generation !== runtime.generation ||
        validateEventHistoryPolicy(eventHistory.policy).length > 0
    ) {
        return false;
    }
    const { countsByKind, capture } = eventHistory;
    if (
        !isJsonObject(countsByKind) || !isJsonObject(capture) ||
        (capture.status !== 'unattached' && capture.status !== 'continuous' && capture.status !== 'gap')
    ) {
        return false;
    }
    const counts = [
        value.atEpochMs,
        counters.commands,
        counters.events,
        counters.failures,
        counters.messages,
        counters.diagnostics,
        resultRetention.retainedResults,
        resultRetention.releasedResults,
        eventHistory.totalEvents,
        eventHistory.retainedEvents,
        eventHistory.evictedEvents,
        eventHistory.reconnects,
        countsByKind.event,
        countsByKind.diagnostic,
        countsByKind.message,
        countsByKind.stats,
        countsByKind.report,
        countsByKind.result,
        countsByKind.state
    ];
    return counts.every((count) => decodeCount(count) !== undefined) &&
        counters.events === eventHistory.totalEvents && counters.messages === countsByKind.message &&
        counters.diagnostics === countsByKind.diagnostic;
}

function decodeCount(value: JsonValue | undefined): number | undefined {
    return Number.isSafeInteger(value) ? decodeNonNegativeInteger(value) : undefined;
}
