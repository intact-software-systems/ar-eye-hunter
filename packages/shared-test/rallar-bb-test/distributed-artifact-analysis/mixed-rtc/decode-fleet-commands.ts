import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeNumber } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isRallarBlackBoxTestResult } from '../../composite-results.ts';
import type { RallarBlackBoxTestCommandKind } from '../../rallar-black-box-test-contracts.ts';

import type { FleetEvidence } from './compute-participants.ts';
import {
    decodeFleetCommandRuntime,
    matchesFleetCommandRuntime,
    matchesFleetStats,
    type FleetCommandRuntime,
    type FleetCommandScope
} from './decode-fleet-command-runtime.ts';
import { matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { isJsonObject, toMixedStartCommandId } from './decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export const FLEET_COMMANDS = [
    { commandId: 'rtc-absence-connect', kind: 'rtc.connect' },
    { commandId: 'mixed-settle', kind: 'loop' },
    { commandId: 'rtc-absence-send-control', kind: 'rtc.send' },
    { commandId: 'rtc-absence-positive-control', kind: 'wait' },
    { commandId: 'rtc-absence-no-leak-probe', kind: 'wait' },
    { commandId: 'rtc-absence-no-send-failures', kind: 'wait' },
    { commandId: 'rtc-absence-stats', kind: 'stats' }
] as const satisfies readonly { commandId: string; kind: RallarBlackBoxTestCommandKind; }[];

type FleetCommand = typeof FLEET_COMMANDS[number];

export type FleetCommandId = FleetCommand['commandId'];
export type FleetCommandResult =
    | {
        readonly status: 'success';
        readonly runtime: FleetCommandRuntime;
        readonly payload: JsonComparisonObject;
        readonly value: JsonComparisonObject;
    }
    | { readonly status: 'failed'; readonly runtime: FleetCommandRuntime; }
    | { readonly status: 'ambiguous'; };

// A disagreement can make either named step ambiguous. Keep it through streaming.
export function resolveFleetCommands(row: JsonComparisonObject, event: JsonComparisonObject): readonly FleetCommand[] {
    if (event.kind !== 'result' || event.topic !== 'rallar.bb.command.result') {
        return [];
    }
    const payloadId = isJsonObject(event.payload) ? event.payload.commandId : undefined;
    const ids = [row.commandId, event.commandId, payloadId];
    return FLEET_COMMANDS.filter(({ commandId }) => ids.includes(commandId));
}

export function decodeFleetCommands(
    evidence: FleetEvidence,
    agentId: string
): ReadonlyMap<FleetCommandId, FleetCommandResult> {
    const { runId } = evidence;
    const scope = { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) };
    const results = new Map<FleetCommandId, FleetCommandResult>();
    const sequenceCounts = new Map<string, number>();
    for (const row of evidence.events) {
        if (!isJsonObject(row) || row.agentId !== agentId || !isJsonObject(row.value)) {
            continue;
        }
        for (const command of resolveFleetCommands(row, row.value)) {
            const result = decodeFleetCommand(row, command, scope);
            const { commandId } = command;
            results.set(commandId, results.has(commandId) ? { status: 'ambiguous' } : result);
            if (result.status === 'ambiguous') {
                continue;
            }
            for (const key of result.runtime.sequenceKeys) {
                sequenceCounts.set(key, (sequenceCounts.get(key) ?? 0) + 1);
            }
        }
    }

    const connect = results.get('rtc-absence-connect');
    const runtime = connect?.status === 'success' ? connect.runtime : undefined;
    for (const [commandId, result] of results) {
        if (result.status !== 'ambiguous' && !matchesFleetCommandRuntime(result.runtime, runtime, sequenceCounts)) {
            results.set(commandId, { status: 'ambiguous' });
        }
    }
    return results;
}

function decodeFleetCommand(
    row: JsonComparisonObject,
    command: FleetCommand,
    scope: FleetCommandScope
): FleetCommandResult {
    const event = row.value;
    if (!isJsonObject(event) || !isJsonObject(event.payload)) {
        return { status: 'ambiguous' };
    }
    const payload = event.payload;
    const { value, capture } = payload;
    const runtime = decodeFleetCommandRuntime(event, capture, scope);
    if (
        !runtime || !matchesIfRecorded(row.name, event.eventId) || !matchesIfRecorded(row.atEpochMs, event.atEpochMs) ||
        !matchesIfRecorded(row.kind, 'rtc-diagnostic') || !matchesIfRecorded(row.status, 'event') ||
        !matchesIfRecorded(event.severity, payload.ok ? 'info' : 'error') ||
        row.commandId !== command.commandId || event.commandId !== command.commandId ||
        payload.commandId !== command.commandId || payload.kind !== command.kind ||
        !isRallarBlackBoxTestResult(payload) || payload.durationMs < 0 || payload.ok !== (payload.status === 'ok') ||
        ![row, event, payload].every((record) => matchesCommandScope(record, scope))
    ) {
        return { status: 'ambiguous' };
    }
    if (value !== undefined && (!isJsonObject(value) || !matchesCommandScope(value, scope))) {
        return { status: 'ambiguous' };
    }
    if (!payload.ok) {
        return { status: 'failed', runtime };
    }
    if (!value || payload.error !== undefined) {
        return { status: 'ambiguous' };
    }
    const valid = command.kind === 'stats'
        ? matchesFleetStats(value, runtime, scope)
        : matchesSuccessValue(command, value);
    return valid
        ? { status: 'success', runtime, payload, value }
        : { status: 'ambiguous' };
}

function matchesSuccessValue(command: FleetCommand, value: JsonComparisonObject): boolean {
    switch (command.kind) {
        case 'wait':
            return matchesIfRecorded(value.cancelled, false) && matchesIfRecorded(value.timedOut, false);
        case 'loop':
            return true;
    }
    if (!matchesIfRecorded(value.connection, 'absenceRtc') || !matchesIfRecorded(value.transport, 'realtime')) {
        return false;
    }
    if (command.kind === 'rtc.send') {
        const observation = value.sendObservation;
        return observation === undefined || (isJsonObject(observation) && observation.commandId === command.commandId &&
            observation.kind === command.kind && observation.ok === true && observation.errorCode === undefined &&
            matchesIfRecorded(observation.transport, 'realtime') && matchesIfRecorded(observation.status, 'sent') &&
            isNonnegativeNumber(observation.durationMs));
    }
    return (
        matchesIfRecorded(value.status, 'connected') &&
        matchesIfRecorded(value.actor, value.clientId) &&
        (value.readiness === undefined || (isJsonObject(value.readiness) && value.readiness.ready === true))
    );
}

function matchesCommandScope(record: JsonComparisonObject, scope: FleetCommandScope): boolean {
    return matchesIfRecorded(record.replayed, false) && matchesIfRecorded(record.runId, scope.runId) &&
        matchesIfRecorded(record.agentId, scope.agentId) &&
        matchesFleetRoom(record, { ...mixedRtcRoomScope, groupId: scope.runId });
}

function matchesIfRecorded(value: JsonValue | undefined, expected: JsonValue | undefined): boolean {
    return value === undefined || value === expected;
}
