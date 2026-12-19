import {
    isGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../../shared/api/group-lifecycle/group-layout-identity.ts';

import type { BlackBoxRallarRealtimeSelection } from '../../../../black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { JsonComparisonObject, JsonValue } from '../../../../json-compare/compare-json-values.ts';
import {
    isClosedRecord,
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { resolveReadiness, type FleetReadiness } from '../compute-fleet-formation.ts';
import type { SendTargets } from '../compute-participants.ts';
import { matchesIfRecorded } from '../decode-fleet-command-envelope.ts';
import {
    decodeFleetRoomPeers,
    matchesFleetRoom,
    type FleetRoomPeers
} from '../decode-fleet-formation-diagnostic.ts';
import { isJsonObject, type MixedCommand } from '../decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope } from '../mixed-rtc-pair.ts';

export interface FleetSelectionRoom {
    readonly source: 'room-ready' | 'explicit' | null;
    readonly state: NonNullable<BlackBoxRallarRealtimeSelection['room']>['state'];
    readonly acceptedLayoutIdentity: GroupLayoutIdentity | null;
    readonly desiredPeers: number;
    readonly readyPeers: number;
    readonly readiness: FleetReadiness;
}

interface SelectionSnapshot extends FleetRoomPeers {
    readonly room: FleetSelectionRoom;
}

export interface FleetSelectionEvidence {
    readonly selectedResults: number | null;
    readonly selection: {
        readonly status: 'observed' | 'missing' | 'invalid';
        readonly room: FleetSelectionRoom | undefined;
        readonly omissions: {
            readonly ready: number;
            readonly desiredNotReady: number;
            readonly outsideDesired: number;
            readonly unknownSelection: number;
        };
    };
}

interface FleetSend {
    readonly send: MixedCommand | undefined;
    readonly targets: SendTargets;
    readonly agentId: string;
    readonly runId: string;
    readonly session: string;
    readonly scoped: boolean;
}

export function computeFleetSelection(input: FleetSend): FleetSelectionEvidence {
    const { send, targets, session } = input;
    const absent = targets.peers.filter((peer) => !targets.reported.has(peer));
    const omissions = { ready: 0, desiredNotReady: 0, outsideDesired: 0, unknownSelection: absent.length };
    if (!send || !input.scoped || targets.peers.includes(session) || !matchesSendCommand(send, input)) {
        return { selectedResults: null, selection: { status: 'invalid', room: undefined, omissions } };
    }

    const selectedResults = targets.reported.size;
    const selection = send.value.selection;
    if (
        selection === undefined ||
        (isJsonObject(selection) && isClosedRecord(selection, ['source', 'room']) && selection.source === 'explicit' &&
            selection.room === undefined)
    ) {
        return { selectedResults, selection: { status: 'missing', room: undefined, omissions } };
    }
    const snapshot = isJsonObject(selection) ? decodeSelectionRoom(selection, session, targets.peers) : undefined;
    if (!snapshot) {
        return { selectedResults, selection: { status: 'invalid', room: undefined, omissions } };
    }

    const ready = absent.filter((peer) => snapshot.ready.has(peer)).length;
    const outsideDesired = absent.filter((peer) => !snapshot.desired.has(peer)).length;
    return {
        selectedResults,
        selection: {
            status: 'observed',
            room: snapshot.room,
            omissions: {
                ready,
                desiredNotReady: absent.length - ready - outsideDesired,
                outsideDesired,
                unknownSelection: 0
            }
        }
    };
}

function matchesSendCommand(send: MixedCommand, input: FleetSend): boolean {
    const { record, value } = send;
    const { targets, agentId, runId } = input;
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    if (
        record.kind !== 'rtc.send' || record.ok !== targets.commandSucceeded ||
        record.status !== (record.ok ? 'ok' : 'failed') ||
        !matchesFleetRoom(record, roomRef) || !value.roomRef ||
        value.connection !== 'absenceRtc' || value.transport !== 'realtime' || value.laneId !== 'realtime' ||
        !Array.isArray(value.results) ||
        !value.results.every((row) => isJsonObject(row) && row.laneId === 'realtime')
    ) {
        return false;
    }
    if (!matchesSendObservation(send, targets)) {
        return false;
    }
    return [record, value].every((entry) =>
        matchesIfRecorded(entry.replayed, false) && matchesIfRecorded(entry.runId, runId) &&
        matchesIfRecorded(entry.agentId, agentId) && matchesIfRecorded(entry.actor, value.actor) &&
        matchesIfRecorded(entry.laneId, value.laneId) && matchesIfRecorded(entry.connection, value.connection) &&
        matchesIfRecorded(entry.transport, value.transport) && matchesIfRecorded(entry.commandId, record.commandId)
    );
}

function matchesSendObservation({ record, value }: MixedCommand, targets: SendTargets): boolean {
    const errorCode = targets.commandSucceeded ? undefined : targets.noPeers
        ? 'RALLAR_BB_RTC_NO_PEERS'
        : 'RALLAR_BB_RTC_PEER_SEND_FAILED';
    if (record.error !== undefined && (!errorCode || !isJsonObject(record.error) || record.error.code !== errorCode)) {
        return false;
    }
    const observation = value.sendObservation;
    return observation === undefined || (isJsonObject(observation) &&
        observation.commandId === record.commandId && observation.kind === record.kind &&
        observation.ok === record.ok && observation.status === value.status && observation.errorCode === errorCode &&
        isNonnegativeNumber(observation.durationMs) && observation.transport === value.transport);
}

export function decodeSelectionRoom(
    selection: JsonComparisonObject,
    session: string,
    declared: readonly string[]
): SelectionSnapshot | undefined {
    const { source, room } = selection;
    if (
        !isClosedRecord(selection, ['source', 'room']) || source === undefined || source === null ||
        !isJsonObject(room) ||
        !isClosedRecord(room, ['state', 'desiredPeerIds', 'readyPeerIds', 'acceptedLayoutIdentity'])
    ) {
        return undefined;
    }
    const peers = decodeFleetRoomPeers(room, session);
    if (!peers) {
        return undefined;
    }
    const summary = toFleetSelectionRoom({
        source,
        state: room.state,
        acceptedLayoutIdentity: room.acceptedLayoutIdentity,
        desiredPeers: peers.desired.size,
        readyPeers: peers.ready.size,
        targets: declared.length
    });
    if (!summary || (summary.source === 'room-ready' && declared.some((peer) => !peers.ready.has(peer)))) {
        return undefined;
    }
    return { ...peers, room: summary };
}

interface SelectionRoomInput {
    readonly source: JsonValue | undefined;
    readonly targets: number;
    readonly state: JsonValue | undefined;
    readonly acceptedLayoutIdentity: JsonValue | undefined;
    readonly desiredPeers: JsonValue | undefined;
    readonly readyPeers: JsonValue | undefined;
}

export function toFleetSelectionRoom(input: SelectionRoomInput): FleetSelectionRoom | undefined {
    const { state, desiredPeers, readyPeers } = input;
    const source = input.source ?? null;
    const acceptedLayoutIdentity = input.acceptedLayoutIdentity ?? null;
    if (
        (source !== null && source !== 'room-ready' && source !== 'explicit') ||
        (source === 'room-ready' && readyPeers !== input.targets) ||
        (acceptedLayoutIdentity !== null && !isGroupLayoutIdentity(acceptedLayoutIdentity)) ||
        !isNonnegativeInteger(desiredPeers) || !isNonnegativeInteger(readyPeers) ||
        readyPeers > desiredPeers || !matchesRoomReadiness(state, desiredPeers, readyPeers)
    ) {
        return undefined;
    }
    return {
        source,
        state,
        acceptedLayoutIdentity,
        desiredPeers,
        readyPeers,
        readiness: resolveReadiness(desiredPeers, readyPeers)
    };
}

function matchesRoomReadiness(
    state: JsonValue | undefined,
    desired: number,
    ready: number
): state is FleetSelectionRoom['state'] {
    // Send selection passes only laneId. Lazy mode requires every desired peer, even for an empty layout.
    switch (state) {
        case 'open':
            return ready === desired;
        case 'connecting':
            return ready < desired;
        case 'failed':
            return ready === 0 && desired > 0;
        case 'degraded':
            return ready > 0 && ready < desired;
        case 'halted':
        case 'idle':
            // Authoritative halt and layout acceptance take precedence over peer counts.
            return true;
        default:
            return false;
    }
}
