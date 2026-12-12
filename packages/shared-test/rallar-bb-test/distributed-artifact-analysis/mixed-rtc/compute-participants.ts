import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import type { MixedRoster } from './compute-mixed-fleet.ts';
import { decodeCommand, decodeMixedStart, isJsonObject } from './compute-mixed-rtc-receipts.ts';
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
    readonly sent: ReadonlySet<string>;
    readonly succeeded: boolean;
}

export interface FleetIndex {
    readonly bySession: Map<string, Agent>;
    readonly byId: Map<string, Agent>;
}

interface SendTargets {
    readonly peers: readonly string[];
    readonly sent: ReadonlySet<string>;
    readonly valid: boolean;
}
export function computeParticipants(evidence: FleetEvidence): FleetIndex {
    const { github, cloudflare } = evidence.roster;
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
        const agent = {
            id,
            github: github.includes(id),
            client: clientId,
            session: sessionId,
            targets: targets.peers,
            sent: targets.sent,
            succeeded: start.succeeded && targets.valid
        };
        clients.add(clientId);
        byId.set(id, agent);
        bySession.set(sessionId, agent);
    }
    return { bySession, byId };
}

function decodeTargets(send: JsonComparisonObject | undefined, clientId: string, runId: string): SendTargets {
    const sent = new Set<string>();
    if (
        !send || send.actor !== clientId || send.roomId !== runId || !Array.isArray(send.peerIds) ||
        !Array.isArray(send.results) || !send.peerIds.every((peer) => typeof peer === 'string' && peer.length)
    ) {
        return { peers: [], sent, valid: false };
    }
    const peers: string[] = send.peerIds;
    for (const target of send.results) {
        if (
            isJsonObject(target) && typeof target.peerId === 'string' && isJsonObject(target.result) &&
            target.result.status === 'sent'
        ) {
            sent.add(target.peerId);
        }
    }
    const valid = send.status === 'sent' && peers.length > 0 && new Set(peers).size === peers.length &&
        peers.length === send.results.length && peers.every((peer) => sent.has(peer));
    return { peers, sent, valid };
}
