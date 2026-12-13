import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isRallarBlackBoxTestResult } from '../../composite-results.ts';
import type { RallarBlackBoxTestCommandKind } from '../../rallar-black-box-test-contracts.ts';

import type { FleetEvidence } from './compute-participants.ts';
import {
    decodeFleetCommandRuntime,
    matchesFleetCommandRuntime,
    matchesFleetStats,
    type FleetCommandRuntime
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

interface CommandScope {
    readonly runId: string;
    readonly agentId: string;
    readonly rootCommandId: string;
}

// A disagreement can make either named step ambiguous. Keep it through streaming.
export function resolveFleetCommands(row: JsonComparisonObject, event: JsonComparisonObject): readonly FleetCommand[] {
    if (event.kind !== 'result' || event.topic !== 'rallar.bb.command.result') {
        return [];
    }
    const payloadId = isJsonObject(event.payload) ? event.payload.commandId : undefined;
    return FLEET_COMMANDS.filter(({ commandId }) =>
        commandId === row.commandId || commandId === event.commandId || commandId === payloadId
    );
}

export function decodeFleetCommands(
    evidence: FleetEvidence,
    agentId: string
): ReadonlyMap<FleetCommandId, FleetCommandResult> {
    const { runId } = evidence;
    const scope = { runId, agentId, rootCommandId: toMixedStartCommandId(runId, agentId) };
    const results = new Map<FleetCommandId, FleetCommandResult>();
    for (const row of evidence.events) {
        if (!isJsonObject(row) || row.agentId !== agentId || !isJsonObject(row.value)) {
            continue;
        }
        for (const command of resolveFleetCommands(row, row.value)) {
            const result = results.has(command.commandId)
                ? { status: 'ambiguous' } as const
                : decodeFleetCommand(row, command, scope);
            results.set(command.commandId, result);
        }
    }

    const connect = results.get('rtc-absence-connect');
    if (connect?.status !== 'success') {
        return results;
    }
    for (const [commandId, result] of results) {
        if (result.status !== 'ambiguous' && !matchesFleetCommandRuntime(connect.runtime, result.runtime)) {
            results.set(commandId, { status: 'ambiguous' });
        }
    }
    return results;
}

function decodeFleetCommand(row: JsonComparisonObject, command: FleetCommand, scope: CommandScope): FleetCommandResult {
    const event = row.value;
    if (!isJsonObject(event) || !isJsonObject(event.payload)) {
        return { status: 'ambiguous' };
    }
    const payload = event.payload;
    const { value, capture } = payload;
    const runtime = decodeFleetCommandRuntime(event.history, capture, scope.rootCommandId);
    const control = event.control;
    if (
        !matchesIfRecorded(row.kind, 'rtc-diagnostic') || !matchesIfRecorded(row.status, 'event') ||
        !matchesIfRecorded(event.severity, payload.ok ? 'info' : 'error') ||
        row.commandId !== command.commandId || event.commandId !== command.commandId ||
        payload.commandId !== command.commandId || payload.kind !== command.kind ||
        !isRallarBlackBoxTestResult(payload) || payload.ok !== (payload.status === 'ok') ||
        ![row, event, payload].every((record) => matchesCommandScope(record, scope)) ||
        !runtime || (control !== undefined && (!isJsonObject(control) || control.runId !== scope.runId ||
            control.agentId !== scope.agentId || control.rootCommandId !== scope.rootCommandId))
    ) {
        return { status: 'ambiguous' };
    }
    if (value !== undefined && (!isJsonObject(value) || !matchesCommandScope(value, scope))) {
        return { status: 'ambiguous' };
    }
    if (!payload.ok) {
        return { status: 'failed', runtime };
    }
    return value && payload.error === undefined && matchesSuccessValue(command, value, runtime)
        ? { status: 'success', runtime, payload, value }
        : { status: 'ambiguous' };
}

function matchesSuccessValue(
    command: FleetCommand,
    value: JsonComparisonObject,
    runtime: FleetCommandRuntime
): boolean {
    if (command.kind === 'stats') {
        return matchesFleetStats(value, runtime);
    }
    if (command.kind === 'wait') {
        return matchesIfRecorded(value.cancelled, false) && matchesIfRecorded(value.timedOut, false);
    }
    if (command.kind !== 'rtc.connect' && command.kind !== 'rtc.send') {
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
            typeof observation.durationMs === 'number' && Number.isFinite(observation.durationMs) &&
            observation.durationMs >= 0);
    }
    return (
        matchesIfRecorded(value.status, 'connected') &&
        (value.actor === undefined || value.actor === value.clientId) &&
        (value.readiness === undefined || (isJsonObject(value.readiness) && value.readiness.ready === true))
    );
}

function matchesCommandScope(record: JsonComparisonObject, scope: CommandScope): boolean {
    return matchesIfRecorded(record.replayed, false) && matchesIfRecorded(record.runId, scope.runId) &&
        matchesIfRecorded(record.agentId, scope.agentId) &&
        matchesFleetRoom(record, { ...mixedRtcRoomScope, groupId: scope.runId });
}

function matchesIfRecorded(value: JsonValue | undefined, expected: string | boolean): boolean {
    return value === undefined || value === expected;
}
