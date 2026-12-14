import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { isIdentityList, isSameIdentitySet } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import { matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export const MIXED_RECIPE_ID = 'rtc-absence-wait-recipe';

export interface Receipt {
    readonly peerId: string;
    readonly remotePeerId: string;
    readonly actor: string;
}

interface Connection {
    readonly command: MixedCommand;
    readonly scoped: boolean;
    readonly clientId: string;
    readonly sessionId: string;
    readonly readyPeerIds: JsonValue | undefined;
}

export interface MixedCommand {
    readonly record: JsonComparisonObject;
    readonly ok: boolean;
    readonly value: JsonComparisonObject;
}

interface MixedStart {
    readonly scoped: boolean;
    readonly results: readonly JsonComparisonObject[];
    readonly succeeded: boolean;
}

const RECIPE_SUFFIX = '-' + MIXED_RECIPE_ID;

export function resolveMixedStarts(runId: string, rows: readonly JsonValue[]): JsonComparisonObject[] {
    const prefix = toMixedStartPrefix(runId);
    return rows.filter(isJsonObject).filter((row) =>
        typeof row.commandId === 'string' && row.commandId.startsWith(prefix) && row.commandId.endsWith(RECIPE_SUFFIX)
    );
}

export function toMixedStartCommandId(runId: string, agentId: string): string {
    return toMixedStartPrefix(runId) + agentId + RECIPE_SUFFIX;
}

function toMixedStartPrefix(runId: string): string {
    return 'distributed-dist-' + runId + '-start-';
}

export function decodeMixedStart(
    runId: string,
    agentId: string,
    starts: readonly JsonComparisonObject[]
): MixedStart | undefined {
    const commandId = toMixedStartCommandId(runId, agentId);
    const matches = starts.filter((row) => row.commandId === commandId);
    const start = matches[0];
    if (matches.length !== 1 || start.agentId !== agentId || start.replayed !== false) {
        return undefined;
    }
    const full = start.fullResult;
    if (
        !isJsonObject(full) || full.commandId !== commandId || !isJsonObject(full.value) ||
        !Array.isArray(full.value.results)
    ) {
        return undefined;
    }
    const { recipeId = MIXED_RECIPE_ID } = full.value;
    const results = full.value.results.filter(isJsonObject);
    return {
        results,
        scoped: recipeId === MIXED_RECIPE_ID && results.length === full.value.results.length &&
            (full.kind === undefined || full.kind === 'recipe.run') &&
            [start, full, full.value].every((record) =>
                (record.runId === undefined || record.runId === runId) &&
                (record.agentId === undefined || record.agentId === agentId) &&
                (record.replayed === undefined || record.replayed === false) &&
                matchesFleetRoom(record, { ...mixedRtcRoomScope, groupId: runId })
            ),
        succeeded: start.ok === true && start.status === 'SUCCESS' && isSuccessfulResult(full) &&
            recipeId === MIXED_RECIPE_ID && results.length === full.value.results.length &&
            results.every(isSuccessfulResult)
    };
}

export function decodeConnection(runId: string, results: readonly JsonComparisonObject[]): Connection | undefined {
    const command = decodeCommand(results, 'rtc-absence-connect');
    if (!command?.ok) {
        return undefined;
    }
    const { record, value: connection } = command;
    if (
        connection.roomId === undefined ||
        !matchesFleetRoom(connection, { ...mixedRtcRoomScope, groupId: runId }) ||
        typeof connection.clientId !== 'string' ||
        !connection.clientId.trim() || typeof connection.sessionId !== 'string' || !connection.sessionId.trim()
    ) {
        return undefined;
    }
    return {
        command,
        scoped: matchesMixedConnection(connection) &&
            (record.actor === undefined || record.actor === connection.clientId) &&
            (connection.laneId === undefined || connection.laneId === 'realtime'),
        clientId: connection.clientId,
        sessionId: connection.sessionId,
        readyPeerIds: isJsonObject(connection.readiness) ? connection.readiness.readyPeerIds : undefined
    };
}

export function matchesConnectionRelease(value: JsonComparisonObject, roster: MixedRoster): boolean {
    return value.barrierId === 'mixed-connected' && value.outcome === 'released' &&
        value.layoutStatus === undefined && isIdentityList(value.arrivedAgentIds) &&
        isSameIdentitySet(value.arrivedAgentIds, [...roster.github, ...roster.cloudflare]);
}

export function matchesMixedConnection(value: JsonComparisonObject): boolean {
    return (value.connection === undefined || value.connection === 'absenceRtc') &&
        (value.transport === undefined || value.transport === 'realtime') &&
        (value.status === undefined || value.status === 'connected') &&
        (value.actor === undefined || value.actor === value.clientId) &&
        (value.readiness === undefined || (isJsonObject(value.readiness) && value.readiness.ready === true));
}

export function decodeReceipt(
    runId: string,
    event: JsonValue | undefined,
    row?: JsonComparisonObject
): Receipt | undefined {
    if (!isJsonObject(event) || !isJsonObject(event.payload)) {
        return undefined;
    }
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    for (const record of [row, event, event.payload]) {
        if (
            record &&
            ((record.replayed !== undefined && record.replayed !== false) || !matchesFleetRoom(record, roomRef))
        ) {
            return undefined;
        }
    }
    const { peerId, remotePeerId, data, roomId } = event.payload;
    if (typeof peerId !== 'string' || !peerId.trim() || typeof remotePeerId !== 'string' || !remotePeerId.trim()) {
        return undefined;
    }
    const received = event.kind === 'message' && event.connection === 'absenceRtc' && event.transport === 'realtime' &&
        event.topic === 'rallar.browser.realtime.message' && roomId !== undefined && isJsonObject(data) &&
        data.topic === 'black-box.absence.control' && data.marker === 'same-room-positive-control';
    return received && typeof data.actor === 'string' ? { peerId, remotePeerId, actor: data.actor } : undefined;
}

export function decodeCommand(
    results: readonly JsonComparisonObject[],
    commandId: string
): MixedCommand | undefined {
    const matches = results.filter((result) => result.commandId === commandId);
    const command = matches[0];
    return matches.length === 1 && isJsonObject(command.value)
        ? { record: command, ok: isSuccessfulResult(command), value: command.value }
        : undefined;
}

function isSuccessfulResult(result: JsonComparisonObject): boolean {
    const { ok, status = 'ok', replayed = false } = result;
    return ok === true && status === 'ok' && replayed === false;
}

export function isJsonObject(value: JsonValue | undefined): value is JsonComparisonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
