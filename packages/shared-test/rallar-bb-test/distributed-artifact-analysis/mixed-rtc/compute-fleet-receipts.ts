import { decodeReceipt, isJsonObject } from './compute-mixed-rtc-receipts.ts';
import { computeParticipants, type Agent, type FleetEvidence, type FleetIndex } from './compute-participants.ts';
import { validateMixedRtcRunId } from './mixed-rtc-pair.ts';

interface Received {
    readonly counts: ReadonlyMap<string, number>;
    readonly valid: boolean;
}

export interface FleetReport {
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
    let unresolvedTargets = 0;
    let invalidParticipants = 0;
    let valid = starts.length === planned && received.valid && index.byId.size === planned &&
        !validateMixedRtcRunId(evidence.runId).length;
    for (const sender of index.byId.values()) {
        if (!sender.succeeded) {
            invalidParticipants++;
            valid = false;
        }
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
            }
            counts.duplicates += Math.max(0, matches - 1);
        }
    }
    const passed = valid && delivery.githubToCloudflare.received > 0 && delivery.cloudflareToGithub.received > 0 &&
        Object.values(delivery).every((counts) =>
            counts.sent === counts.planned && !counts.missing && !counts.duplicates
        ) &&
        computeReachableCount(index) === planned;
    return { planned, ready: index.byId.size, invalidParticipants, unresolvedTargets, delivery, passed };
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
