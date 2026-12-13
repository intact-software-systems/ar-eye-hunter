import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { decodeRtcPeerSendStatus } from '../../runtime/decode-rtc-peer-send-status.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import { decodeCommand, decodeMixedStart, isJsonObject } from './compute-mixed-rtc-receipts.ts';
import { decodeFleetPeerIds, matchesFleetRoom } from './decode-fleet-formation-diagnostic.ts';
import { mixedRtcRoomScope } from './mixed-rtc-pair.ts';

export interface FleetEvidence {
    readonly runId: string;
    readonly roster: MixedRoster;
    readonly rows: readonly JsonValue[];
    readonly events: readonly JsonValue[];
}

export interface Agent {
    readonly id: string;
    readonly github: boolean;
    readonly client: string;
    readonly session: string;
    readonly targets: readonly string[];
    readonly targetsConsistent: boolean;
    readonly sent: ReadonlySet<string>;
    readonly succeeded: boolean;
    readonly readyAtConnect: ReadonlySet<string> | undefined;
    readonly reported: ReadonlySet<string>;
    readonly noPeers: boolean;
}

export interface FleetIndex {
    readonly bySession: Map<string, Agent>;
    readonly byId: Map<string, Agent>;
}

interface SendTargets {
    readonly peers: readonly string[];
    readonly sent: ReadonlySet<string>;
    readonly valid: boolean;
    readonly reported: ReadonlySet<string>;
    readonly noPeers: boolean;
    readonly declared: boolean;
    readonly consistent: boolean;
}

export function computeParticipants(evidence: FleetEvidence): FleetIndex {
    const { github, cloudflare } = evidence.roster;
    const roomRef = { ...mixedRtcRoomScope, groupId: evidence.runId };
    const clients = new Set<string>();
    const bySession = new Map<string, Agent>();
    const byId = new Map<string, Agent>();
    for (const id of [...github, ...cloudflare]) {
        const start = decodeMixedStart(evidence.runId, id, evidence.rows);
        if (!start) {
            continue;
        }
        const connection = decodeCommand(start.results, 'rtc-absence-connect');
        // Preserve declared targets on failed sends. The complete start must still succeed.
        const sends = start.results.filter((command) => command.commandId === 'rtc-absence-send-control');
        const send = sends.length === 1 && isJsonObject(sends[0].value) ? sends[0].value : undefined;
        if (!connection || connection.roomId !== evidence.runId) {
            continue;
        }
        const { clientId, sessionId } = connection;
        if (
            typeof clientId !== 'string' || !clientId.trim() || typeof sessionId !== 'string' || !sessionId.trim() ||
            clients.has(clientId) || bySession.has(sessionId)
        ) {
            continue;
        }
        const targets = decodeTargets(send, clientId, evidence.runId);
        const ready = isJsonObject(connection.readiness) ? connection.readiness.readyPeerIds : undefined;
        const knownReady = Array.isArray(ready) && ready.every((peer) => typeof peer === 'string' && peer.length > 0);
        const agent = {
            id,
            github: github.includes(id),
            client: clientId,
            session: sessionId,
            targets: targets.peers,
            targetsConsistent: targets.consistent && send !== undefined && matchesFleetRoom(send, roomRef),
            readyAtConnect: knownReady && targets.declared ? new Set(ready) : undefined,
            noPeers: targets.noPeers,
            reported: targets.reported,
            sent: targets.sent,
            succeeded: start.succeeded && targets.valid
        };
        clients.add(clientId);
        byId.set(id, agent);
        bySession.set(sessionId, agent);
    }
    return { bySession, byId };
}

export function decodeTargets(send: JsonComparisonObject | undefined, clientId: string, runId: string): SendTargets {
    const sent = new Set<string>();
    const reported = new Set<string>();
    const peerIds = decodeFleetPeerIds(send?.peerIds);
    if (!send || send.actor !== clientId || send.roomId !== runId || !peerIds || !Array.isArray(send.results)) {
        return { peers: [], sent, reported, valid: false, noPeers: false, declared: false, consistent: false };
    }
    let allKnownOutcomes = true;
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
        }
        if (status === 'sent') {
            sent.add(target.peerId);
        }
    }
    const { listed: peers, strictSet, unique } = peerIds;
    const noPeers = send.status === 'no-peers';
    const expectedStatus = send.results.length === 0 ? 'no-peers' : 'sent';
    const consistent = strictSet !== undefined && allKnownOutcomes && send.status === expectedStatus &&
        reported.size === send.results.length && [...reported].every((peer) => strictSet.has(peer));
    const valid = send.status === 'sent' && peers.length > 0 && unique &&
        peers.length === send.results.length && peers.every((peer) => sent.has(peer));
    return { peers, sent, reported, valid, noPeers, declared: true, consistent };
}
