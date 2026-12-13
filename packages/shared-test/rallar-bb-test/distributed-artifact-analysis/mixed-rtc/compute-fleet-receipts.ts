import { computeCommandObservations, type CommandObservation } from './compute-command-observations.ts';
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

export function computeFleetReceipts(evidence: FleetEvidence): FleetReport {
    const { github, cloudflare } = evidence.roster;
    const planned = github.length + cloudflare.length;
    const index = computeParticipants(evidence);
    const delivery = {
        githubToGithub: createCounts(),
        githubToCloudflare: createCounts(),
        cloudflareToGithub: createCounts(),
        cloudflareToCloudflare: createCounts()
    };
    const received = computeReceived(evidence, index);
    const starts = evidence.rows.filter(isJsonObject).filter((row) =>
        typeof row.commandId === 'string' &&
        row.commandId.startsWith('distributed-dist-' + evidence.runId + '-start-') &&
        row.commandId.endsWith('-rtc-absence-wait-recipe')
    );
    const agents: AgentReport[] = [];
    const unavailableAgents = [...github, ...cloudflare].filter((id) => !index.byId.has(id));
    let unresolvedTargets = 0;
    let invalidParticipants = 0;
    let valid = starts.length === planned && received.valid && index.byId.size === planned &&
        !validateMixedRtcRunId(evidence.runId).length;
    for (const sender of index.byId.values()) {
        if (!sender.succeeded) {
            invalidParticipants++;
            valid = false;
        }
        let sentWithoutReceipt = 0;
        for (const session of sender.targets) {
            const receiver = index.bySession.get(session);
            if (!receiver || sender === receiver || !receiver.targets.includes(sender.session)) {
                valid = false;
            }
            if (!receiver) {
                unresolvedTargets++;
                continue;
            }
            const counts = delivery[resolveDirection(sender, receiver)];
            counts.planned++;
            if (sender.sent.has(session)) {
                counts.sent++;
            }
            const matches = received.counts.get(sender.id + '>' + receiver.id) ?? 0;
            if (matches > 0) {
                counts.received++;
            }
            else {
                counts.missing++;
                if (sender.sent.has(session)) {
                    sentWithoutReceipt++;
                }
            }
            counts.duplicates += Math.max(0, matches - 1);
        }
        agents.push(describeAgent(sender, sentWithoutReceipt));
    }
    const passed = valid && delivery.githubToCloudflare.received > 0 && delivery.cloudflareToGithub.received > 0 &&
        Object.values(delivery).every((counts) =>
            counts.sent === counts.planned && !counts.missing && !counts.duplicates
        ) &&
        computeReachableCount(index) === planned;
    return {
        agents,
        unavailableAgents,
        commandOnly: computeCommandObservations(evidence, index, unavailableAgents),
        planned,
        ready: index.byId.size,
        invalidParticipants,
        unresolvedTargets,
        delivery,
        passed
    };
}

function describeAgent(sender: Agent, sentWithoutReceipt: number): AgentReport {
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
        sentWithoutReceipt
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
