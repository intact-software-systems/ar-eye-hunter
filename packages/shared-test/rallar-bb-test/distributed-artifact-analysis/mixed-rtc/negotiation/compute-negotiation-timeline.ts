import { isIdentity } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

import { resolveReceiptSender } from '../compute-fleet-receipts.ts';
import type { FleetIndex } from '../compute-participants.ts';
import {
    decodeFleetPeerIds,
    decodeFleetRoomPeers,
    REALTIME_SEND_STARTED,
    toFleetFormationDiagnostic,
    toScopedFleetFormationDiagnostic
} from '../decode-fleet-formation-diagnostic.ts';
import { decodeReceipt, isJsonObject } from '../decode-mixed-rtc-evidence.ts';

import { decodeLifecycle, type NegotiationHistory, type NegotiationSample } from './decode-negotiation-histories.ts';
import { decodeSignalingObservation } from './decode-signaling-observation.ts';

export interface NegotiationMilestone {
    readonly stage: string;
    readonly offsetMs: number;
    readonly connection: number | null;
    readonly offer: number | null;
}

export interface FleetReplay {
    readonly agents: ReadonlyMap<string, string>;
    readonly index: FleetIndex;
    readonly offers: Map<string, number>;
}

interface Timeline {
    readonly links: Map<string, NegotiationMilestone[]>;
    readonly selected: ReadonlySet<string> | undefined;
}

interface PeerChange {
    readonly kind: 'desired' | 'selected';
    readonly peers: ReadonlySet<string>;
}

function peerChange(sample: NegotiationSample, history: NegotiationHistory): PeerChange | undefined {
    const { agentId, actor, session, roomRef } = history;
    const diagnostic = toFleetFormationDiagnostic({ agentId, value: sample.event });
    if (!diagnostic || !actor || !session) {
        return undefined;
    }
    const scoped = toScopedFleetFormationDiagnostic(diagnostic, roomRef, actor);
    if (scoped.status !== 'scoped') {
        return undefined;
    }
    const { room, peerIds } = scoped.details;
    if (diagnostic.topic === REALTIME_SEND_STARTED) {
        const peers = decodeFleetPeerIds(peerIds)?.strictSet;
        return peers && !peers.has(session) ? { kind: 'selected', peers } : undefined;
    }
    const peers = isJsonObject(room) ? decodeFleetRoomPeers(room, session)?.desired : undefined;
    return peers ? { kind: 'desired', peers } : undefined;
}

function record(links: Timeline['links'], peer: string, milestone: NegotiationMilestone): void {
    const list = links.get(peer) ?? [];
    list.push(milestone);
    links.set(peer, list);
}

function ordinal(ids: Map<string, number>, id: string | undefined): number | null {
    if (!id) {
        return null;
    }
    const number = ids.get(id) ?? ids.size + 1;
    ids.set(id, number);
    return number;
}

function decodeReceivedControl(
    sample: NegotiationSample,
    history: NegotiationHistory,
    replay: FleetReplay
): string | undefined {
    const receipt = decodeReceipt(history.roomRef.groupId, sample.event);
    if (!receipt || receipt.peerId !== history.session) {
        return undefined;
    }
    const sender = resolveReceiptSender(replay.index, receipt, history.agentId);
    return sender?.verifiedSend && replay.agents.get(receipt.remotePeerId) === sender.id
        ? receipt.remotePeerId
        : undefined;
}

interface LifecycleStage {
    readonly peer: string;
    readonly stage: string;
}

function lifecycleStage(sample: NegotiationSample): LifecycleStage | undefined {
    const data = decodeLifecycle(sample)?.data;
    if (!data || !isIdentity(data.peerId)) {
        return undefined;
    }
    const { kind, peerId, laneId } = data;
    if (kind === 'peer-created' || kind === 'peer-established' || kind === 'peer-deleted') {
        return { peer: peerId, stage: kind };
    }
    if (laneId === 'realtime' && (kind === 'lane-open' || kind === 'lane-close' || kind === 'lane-error')) {
        return { peer: peerId, stage: kind };
    }
    return undefined;
}

// Each browser owns its clock and native identifiers. Only an explicit offer ID can link
// the two observers' negotiation attempts. No timing is inferred across browsers.
export function computeNegotiationTimeline(history: NegotiationHistory, replay: FleetReplay): Timeline {
    const links = new Map<string, NegotiationMilestone[]>();
    const connections = new Map<string, number>();
    let desired: ReadonlySet<string> = new Set();
    const sends: ReadonlySet<string>[] = [];
    const { session, start } = history;
    if (!session || start === null) {
        return { links, selected: undefined };
    }
    for (const sample of history.samples) {
        const offsetMs = sample.at - start;
        const local = { offsetMs, connection: null, offer: null };
        const change = peerChange(sample, history);
        if (change?.kind === 'desired') {
            const added = [...change.peers].filter((peer) => !desired.has(peer));
            const removed = [...desired].filter((peer) => !change.peers.has(peer));
            for (const peer of added) {
                record(links, peer, { ...local, stage: 'desired' });
            }
            for (const peer of removed) {
                record(links, peer, { ...local, stage: 'withdrawn' });
            }
            desired = change.peers;
        }
        else if (change) {
            sends.push(change.peers);
            for (const peer of change.peers) {
                record(links, peer, { ...local, stage: 'selected' });
            }
        }
        const life = lifecycleStage(sample);
        if (life) {
            record(links, life.peer, { ...local, stage: life.stage });
        }
        const receipt = decodeReceivedControl(sample, history, replay);
        if (receipt) {
            record(links, receipt, { ...local, stage: 'received-control' });
        }
        const signal = decodeSignalingObservation(sample, session);
        if (signal) {
            const { stage, peer, connectionId, offerId } = signal;
            const connection = ordinal(connections, connectionId);
            const offer = ordinal(replay.offers, offerId && JSON.stringify([[session, peer].sort(), offerId]));
            record(links, peer, { stage, offsetMs, connection, offer });
        }
    }
    return { links, selected: sends.length === 1 ? sends[0] : undefined };
}
