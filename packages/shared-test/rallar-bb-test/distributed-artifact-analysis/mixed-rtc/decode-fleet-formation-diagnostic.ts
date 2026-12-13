import { isSameGroupRef } from '../../../../shared/api/api-type-utils.ts';
import type { GroupRef } from '../../../../shared/api/group-types.ts';
import { decodeExactGroupRef } from '../../../../shared/encoding/decode-exact-group-ref.ts';

import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import { isJsonObject } from './compute-mixed-rtc-receipts.ts';

export const FORMATION_CHANGED = 'rallar.browser.formation.changed';
export const REALTIME_SEND_STARTED = 'rallar.browser.realtime.send_started';

type FleetFormationTopic = typeof FORMATION_CHANGED | typeof REALTIME_SEND_STARTED;

export interface FleetFormationDiagnostic {
    readonly agentId: string;
    readonly topic: FleetFormationTopic;
    readonly event: JsonComparisonObject;
    readonly payload: JsonComparisonObject | undefined;
    readonly replayed: boolean;
}

export type ScopedFleetFormationDiagnostic =
    | { readonly status: 'foreign'; }
    | RoomFleetFormationDiagnostic;

export type RoomFleetFormationDiagnostic =
    | { readonly status: 'malformed'; readonly atEpochMs: number | undefined; }
    | DecodedFleetFormationDiagnostic;

export interface DecodedFleetFormationDiagnostic {
    readonly status: 'scoped';
    readonly atEpochMs: number;
    readonly details: JsonComparisonObject;
}

export function resolveFleetFormationTopic(event: JsonComparisonObject): FleetFormationTopic | undefined {
    const payloadTopic = isJsonObject(event.payload) ? event.payload.topic : undefined;
    if (event.topic === REALTIME_SEND_STARTED || payloadTopic === REALTIME_SEND_STARTED) {
        return REALTIME_SEND_STARTED;
    }
    if (event.topic === FORMATION_CHANGED || payloadTopic === FORMATION_CHANGED) {
        return FORMATION_CHANGED;
    }
    return undefined;
}

export function toFleetFormationDiagnostic(row: JsonComparisonObject): FleetFormationDiagnostic | undefined {
    const { value: event, agentId } = row;
    if (!isJsonObject(event) || typeof agentId !== 'string') {
        return undefined;
    }
    const topic = resolveFleetFormationTopic(event);
    if (!topic) {
        return undefined;
    }
    const payload = isJsonObject(event.payload) ? event.payload : undefined;
    return { agentId, topic, event, payload, replayed: row.replayed === true };
}

export function toScopedFleetFormationDiagnostic(
    diagnostic: FleetFormationDiagnostic,
    expectedRoom: GroupRef,
    actor: string
): ScopedFleetFormationDiagnostic {
    const { event, payload, replayed, topic } = diagnostic;
    const clock = payload?.atEpochMs;
    const atEpochMs = typeof clock === 'number' && Number.isSafeInteger(clock) && clock >= 0 ? clock : undefined;
    const details = payload?.data;
    if (!payload || !isJsonObject(details)) {
        return { status: 'malformed', atEpochMs };
    }
    const roomRef = toRoomRef(details.roomRef);
    if (
        !roomRef || !matchesFleetRoom(event, roomRef) || !matchesFleetRoom(payload, roomRef) ||
        !matchesRoomFields(details, roomRef)
    ) {
        return { status: 'malformed', atEpochMs };
    }
    if (!isSameGroupRef(roomRef, expectedRoom)) {
        return { status: 'foreign' };
    }
    if (
        atEpochMs === undefined || event.kind !== 'diagnostic' || event.topic !== topic || payload.topic !== topic ||
        replayed || event.replayed === true || payload.replayed === true ||
        !matchesDiagnosticSubject(diagnostic, actor)
    ) {
        return { status: 'malformed', atEpochMs };
    }
    return { status: 'scoped', atEpochMs, details };
}

export function toDistinctPeerIds(peerIds: JsonValue | undefined): ReadonlySet<string> | undefined {
    if (!Array.isArray(peerIds) || !peerIds.every((id) => typeof id === 'string' && id.trim().length > 0)) {
        return undefined;
    }
    const distinctPeerIds = new Set<string>(peerIds);
    return distinctPeerIds.size === peerIds.length ? distinctPeerIds : undefined;
}

export function matchesFleetRoom(record: JsonComparisonObject, roomRef: GroupRef): boolean {
    if (!matchesRoomFields(record, roomRef)) {
        return false;
    }
    if (record.roomRef === undefined) {
        return true;
    }
    const duplicate = toRoomRef(record.roomRef);
    return duplicate !== undefined && isSameGroupRef(duplicate, roomRef);
}

function toRoomRef(value: JsonValue | undefined): GroupRef | undefined {
    try {
        return decodeExactGroupRef(value, 'Fleet evidence');
    }
    catch (error) {
        if (error instanceof TypeError) {
            return undefined;
        }
        throw error;
    }
}

function matchesRoomFields(record: JsonComparisonObject, roomRef: GroupRef): boolean {
    const { roomId, groupId, applicationId, workspaceId, scope } = record;
    return (roomId === undefined || roomId === roomRef.groupId) &&
        (groupId === undefined || groupId === roomRef.groupId) &&
        (applicationId === undefined || applicationId === roomRef.applicationId) &&
        (workspaceId === undefined || workspaceId === roomRef.workspaceId) &&
        (scope === undefined || isJsonObject(scope) &&
                scope.applicationId === roomRef.applicationId && scope.workspaceId === roomRef.workspaceId);
}

function matchesDiagnosticSubject(diagnostic: FleetFormationDiagnostic, actor: string): boolean {
    const { event, payload, topic } = diagnostic;
    const sendStarted = topic === REALTIME_SEND_STARTED;
    if (sendStarted) {
        return event.actor === actor && event.connection === 'absenceRtc' && event.transport === 'realtime' &&
            matchesSubjectFields(payload, actor);
    }
    return matchesSubjectFields(event, actor) && matchesSubjectFields(payload, actor);
}

function matchesSubjectFields(record: JsonComparisonObject | undefined, actor: string): boolean {
    return (record?.actor === undefined || record.actor === actor) &&
        (record?.connection === undefined || record.connection === 'absenceRtc') &&
        (record?.transport === undefined || record.transport === 'realtime');
}
