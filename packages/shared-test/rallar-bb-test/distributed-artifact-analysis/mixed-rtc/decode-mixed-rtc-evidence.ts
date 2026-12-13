import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import { matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export const MIXED_RECIPE_ID = 'rtc-absence-wait-recipe';

export interface Receipt {
    readonly peerId: string;
    readonly remotePeerId: string;
    readonly actor: string;
}

interface Connection {
    readonly clientId: string;
    readonly sessionId: string;
    readonly readyPeerIds: JsonValue | undefined;
}

interface MixedCommand {
    readonly ok: boolean;
    readonly value: JsonComparisonObject;
}

interface MixedStart {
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
        succeeded: start.ok === true && start.status === 'SUCCESS' && isSuccessfulResult(full) &&
            recipeId === MIXED_RECIPE_ID && results.length === full.value.results.length &&
            results.every(isSuccessfulResult)
    };
}

export function decodeConnection(runId: string, results: readonly JsonComparisonObject[]): Connection | undefined {
    const command = decodeCommand(results, 'rtc-absence-connect');
    const connection = command?.ok ? command.value : undefined;
    if (
        !connection || connection.roomId === undefined ||
        !matchesFleetRoom(connection, { ...mixedRtcRoomScope, groupId: runId }) ||
        typeof connection.clientId !== 'string' ||
        !connection.clientId.trim() || typeof connection.sessionId !== 'string' || !connection.sessionId.trim()
    ) {
        return undefined;
    }
    return {
        clientId: connection.clientId,
        sessionId: connection.sessionId,
        readyPeerIds: isJsonObject(connection.readiness) ? connection.readiness.readyPeerIds : undefined
    };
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
        ? { ok: isSuccessfulResult(command), value: command.value }
        : undefined;
}

function isSuccessfulResult(result: JsonComparisonObject): boolean {
    const { ok, status = 'ok', replayed = false } = result;
    return ok === true && status === 'ok' && replayed === false;
}

export function isJsonObject(value: JsonValue | undefined): value is JsonComparisonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
