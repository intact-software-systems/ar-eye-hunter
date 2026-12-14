import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isNonnegativeInteger } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isRallarBlackBoxTestResult } from '../../composite-results.ts';
import type { RallarBlackBoxTestCommandKind } from '../../rallar-black-box-test-contracts.ts';

import {
    decodeFleetCommandRuntime,
    type FleetCommandRuntime,
    type FleetCommandScope
} from './decode-fleet-command-runtime.ts';
import { matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { isJsonObject, MIXED_RECIPE_ID, type MixedCommand } from './decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export const FLEET_COMMANDS = [
    { commandId: 'rtc-absence-connect', kind: 'rtc.connect' },
    { commandId: 'mixed-connected', kind: 'barrier' },
    { commandId: 'rtc-absence-send-control', kind: 'rtc.send' },
    { commandId: 'rtc-absence-positive-control', kind: 'wait' },
    { commandId: 'rtc-absence-no-leak-probe', kind: 'wait' },
    { commandId: 'rtc-absence-no-send-failures', kind: 'wait' },
    { commandId: 'rtc-absence-stats', kind: 'stats' }
] as const satisfies readonly { commandId: string; kind: RallarBlackBoxTestCommandKind; }[];

export const FLEET_RECIPE_COMMANDS = [
    { commandId: 'rtc-absence-ensure-group', kind: 'http.request' },
    { commandId: 'rtc-absence-ensure-member', kind: 'http.request' },
    ...FLEET_COMMANDS
] as const satisfies readonly { commandId: string; kind: RallarBlackBoxTestCommandKind; }[];

export type FleetCommandId = typeof FLEET_COMMANDS[number]['commandId'];

export interface FleetChildScope {
    readonly runtime: Pick<FleetCommandRuntime, 'runtimeId' | 'generation'> | undefined;
}

export interface FleetCommandEnvelope {
    readonly runtime: FleetCommandRuntime;
    readonly payload: JsonComparisonObject;
    readonly value: JsonComparisonObject | undefined;
}

export type FleetCommand = typeof FLEET_COMMANDS[number];
type FleetRecipeChild = typeof FLEET_RECIPE_COMMANDS[number];

interface FleetRecipeCommand {
    readonly kind: 'recipe.run';
    readonly commandId: string;
}

interface FleetCommandCandidate {
    readonly command: FleetRecipeChild | FleetRecipeCommand;
    readonly envelope: FleetCommandEnvelope | undefined;
}

export function* decodeFleetCommandCandidates(
    events: readonly JsonValue[],
    scope: FleetCommandScope
): Generator<FleetCommandCandidate> {
    for (const row of events) {
        if (!isJsonObject(row) || row.agentId !== scope.agentId || !isJsonObject(row.value)) {
            continue;
        }
        for (const command of resolveFleetCommands(row, row.value, scope.rootCommandId)) {
            yield { command, envelope: decodeFleetCommandEnvelope(row, command, scope) };
        }
    }
}

// Disagreement between child IDs affects both steps. A conflicting root never displaces a child.
export function resolveFleetCommands(
    row: JsonComparisonObject,
    event: JsonComparisonObject,
    rootCommandId: string
): readonly (FleetRecipeChild | FleetRecipeCommand)[] {
    if (event.kind !== 'result' || event.topic !== 'rallar.bb.command.result') {
        return [];
    }
    const payloadId = isJsonObject(event.payload) ? event.payload.commandId : undefined;
    const ids = [row.commandId, event.commandId, payloadId];
    if (ids.includes(rootCommandId)) {
        return [{ commandId: rootCommandId, kind: 'recipe.run' }];
    }
    if (isJsonObject(event.payload) && event.payload.kind === 'recipe.run') {
        return [];
    }
    return FLEET_RECIPE_COMMANDS.filter(({ commandId }) => ids.includes(commandId));
}

export function decodeFleetCommandEnvelope(
    row: JsonComparisonObject,
    command: FleetRecipeChild | FleetRecipeCommand,
    scope: FleetCommandScope
): FleetCommandEnvelope | undefined {
    const event = row.value;
    if (!isJsonObject(event) || !isJsonObject(event.payload)) {
        return undefined;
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
        return undefined;
    }
    if (value !== undefined && (!isJsonObject(value) || !matchesCommandScope(value, scope))) {
        return undefined;
    }
    if (
        (command.kind === 'recipe.run' || command.kind === 'http.request') && (
            !matchesIfRecorded(row.connection, command.commandId) ||
            !matchesIfRecorded(row.transport, 'control') ||
            (row.action !== 'unknown' && !matchesIfRecorded(row.action, command.kind)) ||
            ![row, event, payload, value].every((record) =>
                matchesIfRecorded(record?.recipeId, MIXED_RECIPE_ID) &&
                matchesIfRecorded(record?.commandId, command.commandId)
            )
        )
    ) {
        return undefined;
    }
    if (payload.ok && payload.error !== undefined) {
        return undefined;
    }
    return { runtime, payload, value };
}

// A missing capture leaves runtime unknown. A conflicting capture invalidates diagnostic attribution.
export function decodeFleetChildScope(
    command: MixedCommand,
    scope: FleetCommandScope,
    connection: FleetChildScope['runtime']
): FleetChildScope | undefined {
    let runtime = connection;
    for (const record of [command.record, command.value]) {
        if (!matchesCommandScope(record, scope)) {
            return undefined;
        }
        const { capture } = record;
        if (capture === undefined) {
            continue;
        }
        if (!isJsonObject(capture) || !matchesIfRecorded(capture.rootCommandId, scope.rootCommandId)) {
            return undefined;
        }
        const { runtimeId, generation } = capture;
        if (runtimeId === undefined && generation === undefined) {
            continue;
        }
        if (
            typeof runtimeId !== 'string' || !runtimeId.trim() || !isNonnegativeInteger(generation) ||
            runtime && (runtime.runtimeId !== runtimeId || runtime.generation !== generation)
        ) {
            return undefined;
        }
        runtime = { runtimeId, generation };
    }
    return { runtime };
}

export function matchesCommandScope(record: JsonComparisonObject, scope: FleetCommandScope): boolean {
    return matchesIfRecorded(record.rootCommandId, scope.rootCommandId) && matchesIfRecorded(record.replayed, false) &&
        matchesIfRecorded(record.runId, scope.runId) &&
        matchesIfRecorded(record.agentId, scope.agentId) &&
        matchesFleetRoom(record, { ...mixedRtcRoomScope, groupId: scope.runId });
}

export function matchesIfRecorded(value: JsonValue | undefined, expected: JsonValue | undefined): boolean {
    return value === undefined || value === expected;
}
