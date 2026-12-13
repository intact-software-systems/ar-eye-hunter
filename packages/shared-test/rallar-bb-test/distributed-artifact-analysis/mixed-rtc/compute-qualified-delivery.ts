import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import type { MixedFleet } from './compute-mixed-fleet.ts';
import { isJsonObject } from './decode-mixed-rtc-evidence.ts';

export interface QualifiedDelivery {
    readonly passed: boolean;
    readonly sent: number | undefined;
    readonly received: number | undefined;
}

interface DirectionSummary {
    readonly sent: number;
    readonly received: number;
    readonly passed: boolean;
}

interface ProviderTotals {
    readonly local: number;
    readonly remote: number;
    readonly cross: number;
}

interface ProviderTraffic {
    readonly within: number;
    readonly cross: number;
}

export function computeQualifiedDelivery(
    fleet: MixedFleet,
    receipts: JsonComparisonObject
): QualifiedDelivery | undefined {
    if (typeof receipts.passed !== 'boolean') {
        return undefined;
    }
    if (fleet.total === 2) {
        const { githubToCloudflare, cloudflareToGithub } = receipts;
        if (
            Object.keys(receipts).some((key) =>
                !['runId', 'observations', 'passed', 'githubToCloudflare', 'cloudflareToGithub'].includes(key)
            ) || typeof githubToCloudflare !== 'boolean' ||
            typeof cloudflareToGithub !== 'boolean'
        ) {
            return undefined;
        }
        const received = Number(githubToCloudflare) + Number(cloudflareToGithub);
        return { passed: receipts.passed && received === 2, received, sent: received === 2 ? 2 : undefined };
    }
    const { delivery, agents, unavailableAgents, commandOnly } = receipts;
    if (
        receipts.githubToCloudflare !== undefined || receipts.cloudflareToGithub !== undefined ||
        !isJsonObject(delivery) || Object.keys(delivery).length !== 4 || !Array.isArray(agents) ||
        !Array.isArray(unavailableAgents) || !Array.isArray(commandOnly)
    ) {
        return undefined;
    }
    const github = fleet.roster.github.length;
    const cloudflare = fleet.roster.cloudflare.length;
    const local = decodeDirection(delivery.githubToGithub, github * (github - 1));
    const remote = decodeDirection(delivery.cloudflareToCloudflare, cloudflare * (cloudflare - 1));
    const outbound = decodeDirection(delivery.githubToCloudflare, github * cloudflare);
    const inbound = decodeDirection(delivery.cloudflareToGithub, github * cloudflare);
    if (!local || !remote || !outbound || !inbound) {
        return { passed: false, sent: undefined, received: undefined };
    }
    const sent = local.sent + remote.sent + outbound.sent + inbound.sent;
    const received = local.received + remote.received + outbound.received + inbound.received;
    const passed = receipts.passed && receipts.planned === fleet.total && receipts.ready === fleet.total &&
        receipts.invalidParticipants === 0 && receipts.unresolvedTargets === 0 && unavailableAgents.length === 0 &&
        commandOnly.length === 0 && sent >= 2 * (fleet.total - 1) &&
        [local, remote, outbound, inbound].every((direction) => direction.passed) &&
        outbound.sent > 0 && outbound.sent === inbound.sent &&
        agents.length === fleet.total &&
        matchesAgentTargets(agents, fleet, { local: local.sent, remote: remote.sent, cross: outbound.sent });
    return { passed, sent, received };
}

function decodeDirection(counts: JsonValue | undefined, maximum: number): DirectionSummary | undefined {
    if (!isJsonObject(counts)) {
        return undefined;
    }
    const { planned, sent, received, missing, duplicates } = counts;
    if (
        typeof planned !== 'number' || !Number.isInteger(planned) || planned < 0 || planned > maximum ||
        typeof sent !== 'number' || !Number.isInteger(sent) || sent < 0 || sent > planned ||
        typeof received !== 'number' || !Number.isInteger(received) || received < 0 || received > planned ||
        missing !== planned - received || typeof duplicates !== 'number' || !Number.isSafeInteger(duplicates) ||
        duplicates < 0
    ) {
        return undefined;
    }
    return { sent, received, passed: sent === planned && missing === 0 && duplicates === 0 };
}

function matchesAgentTargets(agents: readonly JsonValue[], fleet: MixedFleet, totals: ProviderTotals): boolean {
    const github = decodeTargets(agents, fleet.roster.github, fleet.total);
    const cloudflare = decodeTargets(agents, fleet.roster.cloudflare, fleet.total);
    return !!github && !!cloudflare &&
        fitsProvider(github, cloudflare, { within: totals.local, cross: totals.cross }) &&
        fitsProvider(cloudflare, github, { within: totals.remote, cross: totals.cross });
}

function decodeTargets(agents: readonly JsonValue[], provider: readonly string[], total: number): number[] | undefined {
    const targets: number[] = [];
    for (const id of provider) {
        const sender = agents.find((agent) => isJsonObject(agent) && agent.agentId === id);
        if (
            !isJsonObject(sender) || typeof sender.targets !== 'number' || !Number.isInteger(sender.targets) ||
            sender.targets < 1 || sender.targets >= total || sender.noPeers !== false || sender.withoutResult !== 0 ||
            sender.notSent !== 0 || sender.sentWithoutReceipt !== 0
        ) {
            return undefined;
        }
        targets.push(sender.targets);
    }
    return targets.sort((a, b) => b - a);
}

function fitsProvider(
    targets: readonly number[],
    opposite: readonly number[],
    { within, cross }: ProviderTraffic
): boolean {
    // Contract the other provider to one vertex. Connecting it and these agents needs at least one edge per agent.
    if (within % 2 !== 0 || within / 2 + cross < targets.length) {
        return false;
    }
    let total = 0;
    // Each reciprocal edge contributes once to its senders, twice only when both endpoints are in this subset.
    for (let count = 1; count <= targets.length; count++) {
        total += targets[count - 1];
        const sameProvider = Math.min(within, within / 2 + count * (count - 1) / 2, count * (targets.length - 1));
        const across = Math.min(cross, opposite.reduce((sum, degree) => sum + Math.min(count, degree), 0));
        if (total > sameProvider + across) {
            return false;
        }
    }
    return total === within + cross;
}
