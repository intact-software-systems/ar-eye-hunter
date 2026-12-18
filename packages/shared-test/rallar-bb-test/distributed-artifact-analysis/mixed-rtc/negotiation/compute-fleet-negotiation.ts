import type { JsonComparisonObject } from '../../../../json-compare/compare-json-values.ts';
import { isIdentity } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { computeMixedFleet } from '../compute-mixed-fleet.ts';
import { computeParticipants, type FleetEvidence } from '../compute-participants.ts';
import { decodeFleetRoomPeers } from '../decode-fleet-formation-diagnostic.ts';
import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';

import {
    computeNegotiationTimeline,
    type FleetReplay,
    type NegotiationMilestone
} from './compute-negotiation-timeline.ts';
import { computeSignalTransit, type SignalTransit } from './compute-signal-transit.ts';
import {
    decodeNegotiationHistories,
    indexNegotiationSessions,
    type NegotiationHistory
} from './decode-negotiation-histories.ts';

export interface FleetNegotiation {
    readonly signalTransit: SignalTransit;
    readonly observed: number;
    readonly agents: readonly NegotiationAgent[];
}

interface NegotiationAgent {
    readonly agentId: string;
    readonly readiness: NegotiationHistory['readiness'];
    readonly verdictMs: number | null;
    readonly links: readonly NegotiationLink[];
}

interface NegotiationLink {
    readonly peerAgentId: string | null;
    readonly desiredAtReadiness: boolean | null;
    readonly selectedAtSend: boolean | null;
    readonly snapshot: PeerSnapshot | null;
    readonly evidence: 'none' | 'partial' | 'lane-open' | 'received-control';
    readonly milestones: readonly NegotiationMilestone[];
}

interface PeerSnapshot {
    readonly localDescription: boolean;
    readonly remoteDescription: boolean;
    readonly ready: boolean;
}

export function computeFleetNegotiation(evidence: FleetEvidence): FleetNegotiation {
    const { github, cloudflare } = evidence.roster;
    const canonical = computeMixedFleet(String(github.length), String(cloudflare.length));
    if (
        !canonical || !github.every((id, i) => canonical.roster.github[i] === id) ||
        !cloudflare.every((id, i) => canonical.roster.cloudflare[i] === id)
    ) {
        return { observed: 0, agents: [], signalTransit: computeSignalTransit([], new Map()) };
    }
    const index = computeParticipants(evidence);
    const histories = decodeNegotiationHistories(evidence, index);
    const replay = { agents: indexNegotiationSessions(histories), index, offers: new Map<string, number>() };
    const agents = histories.map((history) => replayAgent(history, replay));
    return {
        signalTransit: computeSignalTransit(histories, replay.agents),
        observed: agents.filter((agent) => agent.readiness !== 'missing' && agent.readiness !== 'ambiguous').length,
        agents
    };
}

function decodeSnapshots(rtc: JsonComparisonObject, ready: ReadonlySet<string>): Map<string, PeerSnapshot> {
    const snapshots = new Map<string, PeerSnapshot>();
    if (!Array.isArray(rtc.peers)) {
        return snapshots;
    }
    const seen = new Set<string>();
    for (const peer of rtc.peers) {
        if (!isJsonObject(peer) || !isIdentity(peer.peerId) || !isJsonObject(peer.connection)) {
            continue;
        }
        if (seen.has(peer.peerId)) {
            snapshots.delete(peer.peerId);
            continue;
        }
        seen.add(peer.peerId);
        const { hasLocalDescription, hasRemoteDescription } = peer.connection;
        if (typeof hasLocalDescription === 'boolean' && typeof hasRemoteDescription === 'boolean') {
            snapshots.set(peer.peerId, {
                localDescription: hasLocalDescription,
                remoteDescription: hasRemoteDescription,
                ready: ready.has(peer.peerId)
            });
        }
    }
    return snapshots;
}

function replayAgent(history: NegotiationHistory, replay: FleetReplay): NegotiationAgent {
    const { agentId, readiness, session, start, verdict } = history;
    const verdictMs = verdict && start !== null ? verdict.at - start : null;
    if (!session || start === null) {
        return { agentId, readiness, verdictMs, links: [] };
    }
    if (replay.agents.get(session) !== agentId) {
        return { agentId, readiness: 'ambiguous', verdictMs: null, links: [] };
    }
    const room = verdict?.payload.room;
    const rtc = isJsonObject(room) && isJsonObject(room.rtc) ? room.rtc : {};
    const peers = decodeFleetRoomPeers(rtc, session);
    const snapshots = peers ? decodeSnapshots(rtc, peers.ready) : new Map<string, PeerSnapshot>();
    const { links: timelines, selected } = computeNegotiationTimeline(history, replay);
    const sessions = new Set([...peers?.desired ?? [], ...snapshots.keys(), ...timelines.keys()]);
    sessions.delete(session);
    const links: NegotiationLink[] = [];
    for (const id of sessions) {
        const milestones = timelines.get(id) ?? [];
        const snapshot = snapshots.get(id) ?? null;
        links.push({
            peerAgentId: replay.agents.get(id) ?? null,
            desiredAtReadiness: peers?.desired.has(id) ?? null,
            selectedAtSend: selected?.has(id) ?? null,
            snapshot,
            evidence: describeEvidence(snapshot, milestones),
            milestones
        });
    }
    return { agentId, readiness, verdictMs, links };
}

function describeEvidence(
    snapshot: PeerSnapshot | null,
    milestones: readonly NegotiationMilestone[]
): NegotiationLink['evidence'] {
    const stages = milestones.map((m) => m.stage);
    if (stages.includes('received-control')) {
        return 'received-control';
    }
    if (stages.includes('lane-open')) {
        return 'lane-open';
    }
    return snapshot || stages.some((stage) => stage !== 'desired' && stage !== 'withdrawn' && stage !== 'selected')
        ? 'partial'
        : 'none';
}
