import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../../shared/api/api-type-utils.ts';
import type { GroupRef } from '../../../../shared/api/group-types.ts';
import { decodeExactGroupRef } from '../../../../shared/encoding/decode-exact-group-ref.ts';

import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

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

export interface FleetRoomPeers {
    readonly desired: ReadonlySet<string>;
    readonly ready: ReadonlySet<string>;
}

interface FleetPeerIds {
    readonly listed: readonly string[];
    readonly strictSet: ReadonlySet<string> | undefined;
}

export function isFleetFormationCandidate(event: JsonComparisonObject, roomRef: GroupRef): boolean {
    const payload = isApiJsonObject(event.payload) ? event.payload : undefined;
    return resolveFleetFormationTopic(event.topic, payload?.topic) !== undefined &&
        resolveFleetFormationDetails(event, payload, roomRef) !== 'foreign';
}

export function toFleetFormationDiagnostic(row: JsonComparisonObject): FleetFormationDiagnostic | undefined {
    const { value: event, agentId } = row;
    if (!isApiJsonObject(event) || typeof agentId !== 'string') {
        return undefined;
    }
    const payload = isApiJsonObject(event.payload) ? event.payload : undefined;
    const topic = resolveFleetFormationTopic(event.topic, payload?.topic);
    if (!topic) {
        return undefined;
    }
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
    const details = resolveFleetFormationDetails(event, payload, expectedRoom);
    if (details === 'foreign') {
        return { status: 'foreign' };
    }
    if (
        details === undefined || atEpochMs === undefined ||
        event.kind !== 'diagnostic' || event.topic !== topic || payload?.topic !== topic ||
        replayed || event.replayed === true || payload.replayed === true ||
        !matchesDiagnosticSubject(diagnostic, actor)
    ) {
        return { status: 'malformed', atEpochMs };
    }
    return { status: 'scoped', atEpochMs, details };
}

function resolveFleetFormationTopic(
    eventTopic: JsonValue | undefined,
    payloadTopic: JsonValue | undefined
): FleetFormationTopic | undefined {
    if (eventTopic === REALTIME_SEND_STARTED || payloadTopic === REALTIME_SEND_STARTED) {
        return REALTIME_SEND_STARTED;
    }
    if (eventTopic === FORMATION_CHANGED || payloadTopic === FORMATION_CHANGED) {
        return FORMATION_CHANGED;
    }
    return undefined;
}

function resolveFleetFormationDetails(
    event: JsonComparisonObject,
    payload: JsonComparisonObject | undefined,
    expectedRoom: GroupRef
): JsonComparisonObject | 'foreign' | undefined {
    const details = payload?.data;
    if (!payload || !isApiJsonObject(details)) {
        return undefined;
    }
    const roomRef = toRoomRef(details.roomRef);
    if (
        !roomRef || !matchesFleetRoom(event, roomRef) || !matchesFleetRoom(payload, roomRef) ||
        !matchesRoomFields(details, roomRef)
    ) {
        return undefined;
    }
    return isSameGroupRef(roomRef, expectedRoom) ? details : 'foreign';
}

export function decodeFleetRoomPeers(room: JsonComparisonObject, session: string): FleetRoomPeers | undefined {
    const desired = decodeFleetPeerIds(room.desiredPeerIds)?.strictSet;
    const ready = decodeFleetPeerIds(room.readyPeerIds)?.strictSet;
    if (!desired || !ready || desired.has(session) || [...ready].some((peer) => !desired.has(peer))) {
        return undefined;
    }
    return { desired, ready };
}

export function decodeFleetPeerIds(peerIds: JsonValue | undefined): FleetPeerIds | undefined {
    if (!Array.isArray(peerIds)) {
        return undefined;
    }
    const listed: string[] = [];
    const distinct = new Set<string>();
    let allNonblank = true;
    for (const peerId of peerIds) {
        if (typeof peerId !== 'string' || peerId.length === 0) {
            return undefined;
        }
        allNonblank &&= peerId.trim().length > 0;
        listed.push(peerId);
        distinct.add(peerId);
    }
    const unique = distinct.size === listed.length;
    return { listed, strictSet: unique && allNonblank ? distinct : undefined };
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
        (scope === undefined || isApiJsonObject(scope) &&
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
