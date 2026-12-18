import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { decodeRtcPeerSendStatus, isRtcPeerSendFailure } from '../../runtime/decode-rtc-peer-send-status.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import { decodeFleetChildScope, type FleetChildScope } from './decode-fleet-command-envelope.ts';
import { decodeFleetPeerIds, matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import {
    decodeCommand,
    decodeConnection,
    decodeMixedStart,
    decodeReceipt,
    isJsonObject,
    matchesConnectionRelease,
    resolveMixedStarts,
    toMixedStartCommandId,
    type MixedStart,
    type MixedStartResult,
    type Receipt
} from './decode-mixed-rtc-evidence.ts';
import { mixedRtcRoomScope, validateMixedRtcRunId } from './mixed-rtc-pair.ts';
import { computeFleetSelection, type FleetSelectionEvidence } from './send-diagnosis/compute-fleet-selection.ts';

export interface FleetEvidence {
    readonly runId: string;
    readonly roster: MixedRoster;
    readonly rows: readonly JsonValue[];
    readonly events: readonly JsonValue[];
}

export interface Agent {
    readonly selectionEvidence: FleetSelectionEvidence;
    readonly scopedConnection: FleetChildScope | undefined;
    readonly verifiedSend: boolean;
    readonly id: string;
    readonly github: boolean;
    readonly client: string;
    readonly session: string;
    readonly targets: readonly string[];
    readonly targetsConsistent: boolean;
    readonly notSent: number;
    readonly sent: ReadonlySet<string>;
    readonly sendSucceeded: boolean;
    readonly positiveControl: Receipt | undefined;
    readonly succeeded: boolean;
    readonly readyAtConnect: ReadonlySet<string> | undefined;
    readonly reported: ReadonlySet<string>;
    readonly noPeers: boolean;
}

export interface FleetIndex {
    readonly startResults: readonly MixedStartResult[];
    readonly connections: readonly Agent[];
    readonly exactRoster: boolean;
    readonly bySession: Map<string, Agent>;
    readonly byId: Map<string, Agent>;
}

export interface SendTargets {
    readonly peers: readonly string[];
    readonly notSent: number;
    readonly sent: ReadonlySet<string>;
    readonly commandSucceeded: boolean;
    readonly reported: ReadonlySet<string>;
    readonly noPeers: boolean;
    readonly declared: boolean;
    readonly consistent: boolean;
}

export function computeParticipants(evidence: Pick<FleetEvidence, 'roster' | 'runId' | 'rows'>): FleetIndex {
    const { github, cloudflare } = evidence.roster;
    const planned = [...github, ...cloudflare];
    const starts = resolveMixedStarts(evidence.runId, evidence.rows);
    const startResults: MixedStartResult[] = [];
    const clients = new Set<string>();
    const connections: Agent[] = [];
    const bySession = new Map<string, Agent>();
    const byId = new Map<string, Agent>();
    for (const id of planned) {
        const start = decodeMixedStart(evidence.runId, id, starts);
        startResults.push({ agentId: id, status: start.status });
        const agent = decodeAgent(evidence.runId, evidence.roster, start);
        if (!agent) {
            continue;
        }
        connections.push(agent);
        if (clients.has(agent.client) || bySession.has(agent.session)) {
            continue;
        }
        clients.add(agent.client);
        byId.set(id, agent);
        bySession.set(agent.session, agent);
    }
    const exactRoster = starts.length === planned.length && byId.size === planned.length &&
        !validateMixedRtcRunId(evidence.runId).length;
    return { startResults, connections, bySession, byId, exactRoster };
}

function decodeAgent(runId: string, roster: MixedRoster, start: MixedStart): Agent | undefined {
    const { agentId: id } = start;
    const connection = decodeConnection(runId, start.results);
    if (!connection) {
        return undefined;
    }
    // Failed commands still describe the peers the fleet intended to target.
    const send = decodeCommand(start.results, 'rtc-absence-send-control');
    const wait = decodeCommand(start.results, 'rtc-absence-positive-control');
    const targets = decodeTargets(send?.value, connection.clientId, runId);
    const roomRef = { ...mixedRtcRoomScope, groupId: runId };
    const targetsConsistent = targets.consistent && send !== undefined && matchesFleetRoom(send.value, roomRef);
    const sendSucceeded = targetsConsistent && send.ok && targets.peers.length > 0 &&
        targets.sent.size === targets.peers.length;
    const ready = decodeFleetPeerIds(connection.readyPeerIds);
    const scope = { runId, agentId: id, rootCommandId: toMixedStartCommandId(runId, id) };
    const scopedConnection = start.scoped && connection.scoped
        ? decodeFleetChildScope(connection.command, scope, undefined)
        : undefined;
    const barrier = decodeCommand(start.results, 'mixed-connected');
    const barrierIndex = barrier ? start.results.indexOf(barrier.record) : -1;
    const released = barrier?.record.kind === 'barrier' && matchesConnectionRelease(barrier.value, roster) &&
        start.results[barrierIndex - 1] === connection.command.record &&
        send !== undefined && start.results[barrierIndex + 1] === send.record &&
        decodeFleetChildScope(barrier, scope, scopedConnection?.runtime) !== undefined;
    const scopedSend = send && scopedConnection && decodeFleetChildScope(send, scope, scopedConnection.runtime);
    return {
        scopedConnection,
        verifiedSend: targetsConsistent && send.ok && targets.commandSucceeded && scopedSend !== undefined &&
            !targets.peers.includes(connection.sessionId),
        selectionEvidence: computeFleetSelection({
            send,
            targets,
            agentId: id,
            runId,
            session: connection.sessionId,
            scoped: scopedSend !== undefined && targetsConsistent
        }),
        id,
        github: roster.github.includes(id),
        client: connection.clientId,
        session: connection.sessionId,
        targets: targets.peers,
        notSent: targets.notSent,
        targetsConsistent,
        readyAtConnect: ready && targets.declared ? new Set(ready.listed) : undefined,
        noPeers: targets.noPeers,
        reported: targets.reported,
        sent: targets.sent,
        sendSucceeded,
        positiveControl: wait?.ok ? decodeReceipt(runId, wait.value.event) : undefined,
        succeeded: start.succeeded && released && sendSucceeded
    };
}

export function decodeTargets(send: JsonComparisonObject | undefined, clientId: string, runId: string): SendTargets {
    const sent = new Set<string>();
    const reported = new Set<string>();
    const peerIds = decodeFleetPeerIds(send?.peerIds);
    if (!send || send.actor !== clientId || send.roomId !== runId || !peerIds || !Array.isArray(send.results)) {
        return {
            peers: [],
            notSent: 0,
            sent,
            reported,
            commandSucceeded: false,
            noPeers: false,
            declared: false,
            consistent: false
        };
    }
    const nonSends = new Set<string>();
    let allKnownOutcomes = true;
    let peerFailed = false;
    for (const target of send.results) {
        if (
            !isJsonObject(target) || typeof target.peerId !== 'string' || !isJsonObject(target.result) ||
            typeof target.result.status !== 'string'
        ) {
            continue;
        }
        reported.add(target.peerId);
        const status = decodeRtcPeerSendStatus(target.result.status);
        if (status === undefined) {
            allKnownOutcomes = false;
            continue;
        }
        peerFailed ||= isRtcPeerSendFailure(status);
        if (status === 'sent') {
            sent.add(target.peerId);
        }
        else {
            nonSends.add(target.peerId);
        }
    }
    const { listed: peers, strictSet } = peerIds;
    const noPeers = send.status === 'no-peers';
    const expectedStatus = send.results.length === 0 ? 'no-peers' : 'sent';
    const consistent = strictSet !== undefined && allKnownOutcomes && send.status === expectedStatus &&
        reported.size === send.results.length && [...reported].every((peer) => strictSet.has(peer));
    const commandSucceeded = consistent && !noPeers && !peerFailed;
    const notSent = [...nonSends].filter((peer) => peers.includes(peer) && !sent.has(peer)).length;
    return { peers, sent, reported, notSent, commandSucceeded, noPeers, declared: true, consistent };
}
