import { computeRoomEntries, type RoomEntries } from '../room-entries/compute-room-entries.ts';

import { computeCommandObservations, type CommandObservation } from './compute-command-observations.ts';
import { computeFleetFormation, type FleetFormationComparison } from './compute-fleet-formation.ts';
import {
    computeParticipants,
    type Agent,
    type FleetEvidence,
    type FleetIndex
} from './compute-participants.ts';
import {
    decodeReceipt,
    isJsonObject,
    type MixedStartResult,
    type Receipt
} from './decode-mixed-rtc-evidence.ts';
import { computeReachableCount } from './qualification/compute-layout-agreement.ts';
import {
    computeFleetDiagnosis,
    type FleetAgentOutcomes,
    type FleetDiagnosis
} from './send-diagnosis/compute-fleet-diagnosis.ts';
import { computeFleetTiming, type FleetTiming, type RecordedDelivery } from './timing/compute-fleet-timing.ts';

interface Received {
    readonly receipts: ReadonlyMap<string, RecordedDelivery>;
    readonly valid: boolean;
}

interface OneWayTarget {
    readonly sender: string;
    readonly receiver: string;
}

interface AgentReport extends FleetAgentOutcomes {
    readonly agentId: string;
    readonly targetChanges: { readonly added: number; readonly removed: number; } | null;
    readonly formation: FleetFormationComparison;
}

export interface FleetReport {
    readonly startResults: readonly MixedStartResult[];
    readonly timing: FleetTiming;
    readonly diagnosis: FleetDiagnosis;
    readonly commandOnly: readonly CommandObservation[];
    readonly agents: readonly AgentReport[];
    readonly unavailableAgents: readonly string[];
    readonly planned: number;
    readonly ready: number;
    readonly reachableAgents: number;
    readonly oneWayTargets: readonly OneWayTarget[];
    readonly unresolvedTargets: number;
    readonly invalidParticipants: number;
    readonly delivery: Record<Direction, Counts>;
    readonly roomEntries: RoomEntries;
    readonly passed: boolean;
}

type Direction = 'githubToGithub' | 'githubToCloudflare' | 'cloudflareToGithub' | 'cloudflareToCloudflare';

interface Counts {
    planned: number;
    sent: number;
    received: number;
    missing: number;
    duplicates: number;
}

interface FleetDelivery {
    readonly matrix: FleetReport['delivery'];
    readonly oneWayTargets: readonly OneWayTarget[];
    readonly sentWithoutReceipt: ReadonlyMap<string, number>;
    readonly unresolvedTargets: number;
    readonly validTargets: boolean;
}

export function computeFleetReceipts(evidence: FleetEvidence): FleetReport {
    const { github, cloudflare } = evidence.roster;
    const planned = github.length + cloudflare.length;
    const index = computeParticipants(evidence);
    const formation = computeFleetFormation(evidence, index);
    const received = computeReceived(evidence, index);
    const delivery = computeDelivery(index, received.receipts);
    const { matrix, sentWithoutReceipt, unresolvedTargets, validTargets, oneWayTargets } = delivery;
    const participants = [...index.byId.values()];
    const reachableAgents = computeReachableCount(new Map(participants.map((agent) => [agent.session, agent.targets])));
    const invalidParticipants = participants.filter((agent) => !agent.succeeded).length;
    const valid = index.exactRoster && received.valid && validTargets && invalidParticipants === 0;
    const passed = valid && matrix.githubToCloudflare.received > 0 && matrix.cloudflareToGithub.received > 0 &&
        Object.values(matrix).every((counts) =>
            counts.sent === counts.planned && !counts.missing && !counts.duplicates
        ) &&
        reachableAgents === planned;
    const unavailableAgents = [...github, ...cloudflare].filter((id) => !index.byId.has(id));
    const agents = participants.map((sender) =>
        describeAgent(
            sender,
            sentWithoutReceipt.get(sender.id) ?? 0,
            formation.get(sender.id) ?? { status: 'unknown' }
        )
    );
    return {
        agents,
        startResults: index.startResults,
        timing: computeFleetTiming(evidence, index, received.receipts),
        diagnosis: computeFleetDiagnosis(agents, planned),
        unavailableAgents,
        commandOnly: computeCommandObservations(evidence, index),
        planned,
        ready: index.byId.size,
        reachableAgents,
        oneWayTargets,
        invalidParticipants,
        unresolvedTargets,
        delivery: matrix,
        roomEntries: computeRoomEntries([...github, ...cloudflare], evidence.events),
        passed
    };
}

function computeDelivery(index: FleetIndex, received: Received['receipts']): FleetDelivery {
    const matrix = {
        githubToGithub: createCounts(),
        githubToCloudflare: createCounts(),
        cloudflareToGithub: createCounts(),
        cloudflareToCloudflare: createCounts()
    };
    const sentWithoutReceipt = new Map<string, number>();
    const oneWayTargets: OneWayTarget[] = [];
    let unresolvedTargets = 0;
    let hasSelfTarget = false;
    for (const sender of index.byId.values()) {
        let missingReceipts = 0;
        const oneWayReceivers = new Set<string>();
        for (const session of sender.targets) {
            const receiver = index.bySession.get(session);
            if (!receiver) {
                unresolvedTargets++;
                continue;
            }
            if (sender === receiver) {
                hasSelfTarget = true;
            }
            else if (receiver.targetsConsistent && !receiver.targets.includes(sender.session)) {
                oneWayReceivers.add(receiver.id);
            }
            const counts = matrix[resolveDirection(sender, receiver)];
            const sent = sender.sent.has(session);
            counts.planned++;
            if (sent) {
                counts.sent++;
            }
            const matches = received.get(sender.id + '>' + receiver.id)?.count ?? 0;
            if (matches > 0) {
                counts.received++;
                counts.duplicates += matches - 1;
            }
            else {
                counts.missing++;
                missingReceipts += Number(sent);
            }
        }
        for (const receiver of oneWayReceivers) {
            oneWayTargets.push({ sender: sender.id, receiver });
        }
        sentWithoutReceipt.set(sender.id, missingReceipts);
    }
    const validTargets = !hasSelfTarget && unresolvedTargets === 0 && oneWayTargets.length === 0;
    return { matrix, sentWithoutReceipt, unresolvedTargets, validTargets, oneWayTargets };
}

function describeAgent(
    sender: Agent,
    sentWithoutReceipt: number,
    formation: FleetFormationComparison
): AgentReport {
    const ready = sender.readyAtConnect;
    const targetChanges = ready
        ? {
            added: sender.targets.filter((peer) => !ready.has(peer)).length,
            removed: [...ready].filter((peer) => !sender.targets.includes(peer)).length
        }
        : null;
    return {
        agentId: sender.id,
        ...sender.selectionEvidence,
        targetChanges,
        targets: sender.targets.length,
        noPeers: sender.noPeers,
        withoutResult: sender.targets.filter((peer) => !sender.reported.has(peer)).length,
        notSent: sender.notSent,
        sentWithoutReceipt,
        formation
    };
}

function computeReceived(evidence: FleetEvidence, index: FleetIndex): Received {
    const receipts = new Map<string, RecordedDelivery>();
    let valid = true;
    for (const row of evidence.events) {
        if (!isJsonObject(row)) {
            valid = false;
            continue;
        }
        const receipt = decodeReceipt(evidence.runId, row.value, row);
        if (!receipt) {
            continue;
        }
        const sender = typeof row.agentId === 'string' ? resolveReceiptSender(index, receipt, row.agentId) : undefined;
        if (!sender) {
            valid = false;
            continue;
        }
        const key = sender.id + '>' + row.agentId;
        receipts.set(key, { row, count: (receipts.get(key)?.count ?? 0) + 1 });
    }
    return { receipts, valid };
}

export function resolveReceiptSender(index: FleetIndex, receipt: Receipt, agentId: string): Agent | undefined {
    const sender = index.bySession.get(receipt.remotePeerId);
    const receiver = index.bySession.get(receipt.peerId);
    if (
        !sender || receiver?.id !== agentId || sender.client !== receipt.actor ||
        !sender.targets.includes(receiver.session)
    ) {
        return undefined;
    }
    return sender;
}

function createCounts(): Counts {
    return { planned: 0, sent: 0, received: 0, missing: 0, duplicates: 0 };
}

function resolveDirection(sender: Agent, receiver: Agent): Direction {
    if (sender.github) {
        return receiver.github ? 'githubToGithub' : 'githubToCloudflare';
    }
    return receiver.github ? 'cloudflareToGithub' : 'cloudflareToCloudflare';
}
