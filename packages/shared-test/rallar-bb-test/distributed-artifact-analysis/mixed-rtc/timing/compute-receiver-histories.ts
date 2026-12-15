import type { JsonComparisonObject } from '../../../../json-compare/compare-json-values.ts';
import {
    isIdentityList,
    isNonnegativeInteger,
    isSameIdentitySet
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import type { Agent, FleetEvidence, FleetIndex } from '../compute-participants.ts';
import { matchesIfRecorded } from '../decode-fleet-command-envelope.ts';
import {
    decodeFleetCommandRuntime,
    matchesCommandScope,
    matchesFleetCommandRuntime,
    type FleetCommandRuntime,
    type FleetCommandScope
} from '../decode-fleet-command-runtime.ts';
import {
    isJsonObject,
    matchesConnectionRelease,
    toMixedStartCommandId
} from '../decode-mixed-rtc-evidence.ts';

interface TimedEvent {
    readonly event: JsonComparisonObject;
    readonly runtime: FleetCommandRuntime;
    readonly at: number;
}

interface ReadyRound {
    readonly barrierId: string;
    readonly at: number;
}

export interface ReceiverHistory {
    readonly scope: FleetCommandScope;
    readonly agent: Agent | undefined;
    readonly barriers: TimedEvent[];
}

const arrived = 'rallar.bb.barrier.arrived';
const resolved = 'rallar.bb.barrier.resolved';

export function isFleetBarrierEvent(event: JsonComparisonObject): boolean {
    return event.kind === 'event' && (event.topic === arrived || event.topic === resolved);
}

export function computeReceiverHistories(
    evidence: FleetEvidence,
    index: FleetIndex,
    ids: readonly string[]
): Map<string, ReceiverHistory> {
    const histories = new Map<string, ReceiverHistory>();
    for (const agentId of ids) {
        const scope = { runId: evidence.runId, agentId, rootCommandId: toMixedStartCommandId(evidence.runId, agentId) };
        histories.set(agentId, { scope, agent: index.byId.get(agentId), barriers: [] });
    }
    for (const row of evidence.events) {
        if (
            !isJsonObject(row) || typeof row.agentId !== 'string' || !isJsonObject(row.value) ||
            !isFleetBarrierEvent(row.value)
        ) {
            continue;
        }
        const history = histories.get(row.agentId);
        if (history) {
            const sample = decodeTimedEvent(row, history);
            if (!sample) {
                histories.delete(row.agentId);
                continue;
            }
            history.barriers.push(sample);
        }
    }
    return histories;
}

export function decodeTimedEvent(row: JsonComparisonObject, history: ReceiverHistory): TimedEvent | undefined {
    const event = row.value;
    if (
        !isJsonObject(event) || !isNonnegativeInteger(event.atEpochMs) ||
        !matchesIfRecorded(row.atEpochMs, event.atEpochMs) ||
        !matchesIfRecorded(row.name, event.eventId) || !matchesCommandScope(row, history.scope) ||
        !matchesCommandScope(event, history.scope)
    ) {
        return undefined;
    }
    const runtime = decodeFleetCommandRuntime(event, undefined, history.scope);
    const reference = history.agent?.scopedConnection?.runtime;
    if (
        !runtime ||
        reference && (runtime.runtimeId !== reference.runtimeId || runtime.generation !== reference.generation)
    ) {
        return undefined;
    }
    return { event, runtime, at: event.atEpochMs };
}

export function precedes(first: TimedEvent, second: TimedEvent): boolean {
    return first.at <= second.at && first.runtime.eventOrdinal < second.runtime.eventOrdinal &&
        matchesFleetCommandRuntime(first.runtime, second.runtime);
}

export function matchesConnection(barriers: readonly TimedEvent[], evidence: FleetEvidence): boolean {
    const [start, end] = barriers;
    if (!end || !precedes(start, end) || start.event.topic !== arrived || end.event.topic !== resolved) {
        return false;
    }
    const opening = start.event.payload;
    const closing = end.event.payload;
    return isJsonObject(opening) && opening.barrierId === 'mixed-connected' && opening.layout === undefined &&
        isJsonObject(closing) && isJsonObject(closing.resolution) &&
        matchesConnectionRelease({ ...closing.resolution, barrierId: closing.barrierId }, evidence.roster);
}

export function decodeReady(history: ReceiverHistory, ids: readonly string[]): ReadyRound | undefined {
    const { barriers, agent } = history;
    for (let i = 2; i < barriers.length; i += 2) {
        const start = barriers[i];
        const end = barriers[i + 1];
        if (
            !end || !precedes(barriers[i - 1], start) || !precedes(start, end) || start.event.topic !== arrived ||
            end.event.topic !== resolved
        ) {
            return undefined;
        }
        const opening = start.event.payload;
        const closing = end.event.payload;
        if (
            !isJsonObject(opening) || !isJsonObject(opening.layout) ||
            agent && opening.layout.agentId !== agent.session ||
            opening.barrierId !== 'mixed-layout-' + (i / 2) || !isJsonObject(closing) ||
            closing.barrierId !== opening.barrierId
        ) {
            return undefined;
        }
        const resolution = closing.resolution;
        if (
            !isJsonObject(resolution) || resolution.outcome !== 'released' ||
            !isIdentityList(resolution.arrivedAgentIds) || !isSameIdentitySet(resolution.arrivedAgentIds, ids)
        ) {
            return undefined;
        }
        if (resolution.layoutStatus === 'ready') {
            return i + 2 === barriers.length ? { barrierId: opening.barrierId, at: end.at } : undefined;
        }
        if (resolution.layoutStatus !== 'incomplete' && resolution.layoutStatus !== 'diverged') {
            return undefined;
        }
    }
    return undefined;
}
