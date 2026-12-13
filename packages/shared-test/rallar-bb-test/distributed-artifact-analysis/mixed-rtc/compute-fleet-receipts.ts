import { computeCommandObservations, type CommandObservation } from './compute-command-observations.ts';
import { computeFleetFormation, type FleetFormationComparison } from './compute-fleet-formation.ts';
import { decodeReceipt, isJsonObject } from './compute-mixed-rtc-receipts.ts';
import { computeParticipants, type Agent, type FleetEvidence, type FleetIndex } from './compute-participants.ts';
import { validateMixedRtcRunId } from './mixed-rtc-pair.ts';

interface Received {
    readonly counts: ReadonlyMap<string, number>;
    readonly valid: boolean;
}

interface AgentReport {
    readonly agentId: string;
    readonly targetChanges: { readonly added: number; readonly removed: number; } | null;
    readonly targets: number;
    readonly noPeers: boolean;
    readonly withoutResult: number;
    readonly notSent: number;
    readonly sentWithoutReceipt: number;
    readonly formation: FleetFormationComparison;
}

export interface FleetReport {
    readonly commandOnly: readonly CommandObservation[];
    readonly agents: readonly AgentReport[];
    readonly unavailableAgents: readonly string[];
    readonly planned: number;
    readonly ready: number;
    readonly unresolvedTargets: number;
    readonly invalidParticipants: number;
    readonly delivery: Record<Direction, Counts>;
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
    const { matrix, sentWithoutReceipt, unresolvedTargets, validTargets } = computeDelivery(index, received.counts);
    const starts = evidence.rows.filter(isJsonObject).filter((row) =>
        typeof row.commandId === 'string' &&
        row.commandId.startsWith('distributed-dist-' + evidence.runId + '-start-') &&
        row.commandId.endsWith('-rtc-absence-wait-recipe')
    );
    const participants = [...index.byId.values()];
    const invalidParticipants = participants.filter((agent) => !agent.succeeded).length;
    const valid = starts.length === planned && received.valid && validTargets && invalidParticipants === 0 &&
        index.byId.size === planned && !validateMixedRtcRunId(evidence.runId).length;
    const passed = valid && matrix.githubToCloudflare.received > 0 && matrix.cloudflareToGithub.received > 0 &&
        Object.values(matrix).every((counts) =>
            counts.sent === counts.planned && !counts.missing && !counts.duplicates
        ) &&
        computeReachableCount(index) === planned;
    const unavailableAgents = [...github, ...cloudflare].filter((id) => !index.byId.has(id));
    return {
        agents: participants.map((sender) =>
            describeAgent(
                sender,
                sentWithoutReceipt.get(sender.id) ?? 0,
                formation.get(sender.id) ?? { status: 'unknown' }
            )
        ),
        unavailableAgents,
        commandOnly: computeCommandObservations(evidence, index, unavailableAgents),
        planned,
        ready: index.byId.size,
        invalidParticipants,
        unresolvedTargets,
        delivery: matrix,
        passed
    };
}

function computeDelivery(index: FleetIndex, received: Received['counts']): FleetDelivery {
    const matrix = {
        githubToGithub: createCounts(),
        githubToCloudflare: createCounts(),
        cloudflareToGithub: createCounts(),
        cloudflareToCloudflare: createCounts()
    };
    const sentWithoutReceipt = new Map<string, number>();
    let unresolvedTargets = 0;
    let validTargets = true;
    for (const sender of index.byId.values()) {
        let missingReceipts = 0;
        for (const session of sender.targets) {
            const receiver = index.bySession.get(session);
            if (!receiver || sender === receiver || !receiver.targets.includes(sender.session)) {
                validTargets = false;
            }
            if (!receiver) {
                unresolvedTargets++;
                continue;
            }
            const counts = matrix[resolveDirection(sender, receiver)];
            const sent = sender.sent.has(session);
            counts.planned++;
            if (sent) {
                counts.sent++;
            }
            const matches = received.get(sender.id + '>' + receiver.id) ?? 0;
            if (matches === 0) {
                counts.missing++;
                if (sent) {
                    missingReceipts++;
                }
                continue;
            }
            counts.received++;
            counts.duplicates += matches - 1;
        }
        sentWithoutReceipt.set(sender.id, missingReceipts);
    }
    return { matrix, sentWithoutReceipt, unresolvedTargets, validTargets };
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
        targetChanges,
        targets: sender.targets.length,
        noPeers: sender.noPeers,
        withoutResult: sender.targets.filter((peer) => !sender.reported.has(peer)).length,
        notSent: sender.targets.filter((peer) => sender.reported.has(peer) && !sender.sent.has(peer)).length,
        sentWithoutReceipt,
        formation
    };
}

function computeReceived(evidence: FleetEvidence, index: FleetIndex): Received {
    const counts = new Map<string, number>();
    let valid = true;
    for (const row of evidence.events) {
        if (!isJsonObject(row)) {
            valid = false;
            continue;
        }
        const receipt = decodeReceipt(evidence.runId, row.value);
        if (!receipt) {
            continue;
        }
        const sender = index.bySession.get(receipt.remotePeerId);
        const receiver = index.bySession.get(receipt.peerId);
        if (
            !sender || !receiver || receiver.id !== row.agentId || sender.client !== receipt.actor ||
            !sender.targets.includes(receiver.session)
        ) {
            valid = false;
            continue;
        }
        const key = sender.id + '>' + receiver.id;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { counts, valid };
}

function computeReachableCount(index: FleetIndex): number {
    const first = index.bySession.keys().next().value;
    if (!first) {
        return 0;
    }
    const reached = new Set([first]);
    for (const session of reached) {
        for (const peer of index.bySession.get(session)?.targets ?? []) {
            reached.add(peer);
        }
    }
    return reached.size;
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
