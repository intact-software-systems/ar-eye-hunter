import { jsonEquals } from '../../../../shared/repository/state-utils.ts';
import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';

import { computeFleetIceReport } from './compute-fleet-ice-report.ts';
import { decodeFleetObservations } from './compute-fleet-replay.ts';
import type { IceRouteSummary } from './compute-ice-summary.ts';
import type { MixedFleet } from './compute-mixed-fleet.ts';
import type { MixedRtcObservation } from './compute-mixed-rtc-receipts.ts';
import { isJsonObject } from './decode-mixed-rtc-evidence.ts';

export interface QualificationEvidence {
    readonly runId: string;
    readonly fleet: MixedFleet;
    readonly outcome: JsonValue | undefined;
    readonly receipts: JsonValue | undefined;
    readonly ice: JsonValue | undefined;
    readonly cloudflare: readonly MixedRtcObservation[];
}

export interface MixedQualification {
    readonly controller: boolean | undefined;
    readonly runnerCleanup: boolean | undefined;
    readonly delivery: QualifiedDelivery | undefined;
    readonly sampled: number;
    readonly measured: number;
    readonly routes: readonly IceRouteSummary[];
    readonly stopReason: 'controller' | 'cleanup' | 'evidence' | 'delivery' | 'ice' | undefined;
}

interface QualifiedDelivery {
    readonly passed: boolean;
    readonly sent: number | undefined;
    readonly received: number | undefined;
}

export function computeMixedQualification(evidence: QualificationEvidence): MixedQualification {
    const { runId, fleet, outcome, receipts, cloudflare } = evidence;
    const runner = isJsonObject(outcome) && outcome.runId === runId && outcome.github === fleet.roster.github.length &&
            outcome.cloudflare === fleet.roster.cloudflare.length && outcome.cloudflareOwner === 'cli'
        ? outcome
        : undefined;
    const controller = typeof runner?.controllerSucceeded === 'boolean' ? runner.controllerSucceeded : undefined;
    const runnerCleanup = typeof runner?.cleanup === 'boolean' ? runner.cleanup : undefined;
    const matching = isJsonObject(receipts) && receipts.runId === runId ? receipts : undefined;
    const github = decodeFleetObservations(matching?.observations, fleet.roster.github);
    const ice = computeFleetIceReport(runId, fleet.roster, [...github ?? [], ...cloudflare]);
    const { sampled, measured } = ice.coverage;
    const delivery = matching ? computeDelivery(fleet, matching) : undefined;
    const summary = { controller, runnerCleanup, delivery, sampled, measured, routes: ice.routes };
    if (controller === false) {
        return { ...summary, stopReason: 'controller' };
    }
    if (runnerCleanup === false) {
        return { ...summary, stopReason: 'cleanup' };
    }
    if (
        !runner || !controller || !runnerCleanup || runner.throttled !== false ||
        runner.collectionFailure !== undefined ||
        runner.providerHttpStatus !== undefined || !matching || !github || !delivery ||
        !jsonEquals(matching.observations, github) ||
        !matchesRunnerIce(evidence, matching, github)
    ) {
        return { ...summary, stopReason: 'evidence' };
    }
    if (!delivery.passed) {
        return { ...summary, stopReason: 'delivery' };
    }
    if (measured !== fleet.total) {
        return { ...summary, stopReason: 'ice' };
    }
    return { ...summary, stopReason: runner.stage === 'complete' ? undefined : 'evidence' };
}

function matchesRunnerIce(
    evidence: QualificationEvidence,
    receipts: JsonComparisonObject,
    github: readonly MixedRtcObservation[]
): boolean {
    const { runId, fleet, ice } = evidence;
    if (fleet.total === 2) {
        return ice === undefined && receipts.coverage === undefined && receipts.delivery === undefined;
    }
    const expected = computeFleetIceReport(runId, fleet.roster, github);
    return jsonEquals(ice, expected) && jsonEquals(receipts.coverage, expected.coverage) &&
        jsonEquals(receipts.routes, expected.routes);
}

function computeDelivery(fleet: MixedFleet, receipts: JsonComparisonObject): QualifiedDelivery | undefined {
    if (typeof receipts.passed !== 'boolean') {
        return undefined;
    }
    if (fleet.total === 2) {
        const { githubToCloudflare, cloudflareToGithub } = receipts;
        if (typeof githubToCloudflare !== 'boolean' || typeof cloudflareToGithub !== 'boolean') {
            return undefined;
        }
        const received = Number(githubToCloudflare) + Number(cloudflareToGithub);
        return { passed: receipts.passed && received === 2, received, sent: received === 2 ? 2 : undefined };
    }
    const { delivery, agents, unavailableAgents, commandOnly } = receipts;
    if (
        !isJsonObject(delivery) || Object.keys(delivery).length !== 4 || !Array.isArray(agents) ||
        !Array.isArray(unavailableAgents) || !Array.isArray(commandOnly)
    ) {
        return undefined;
    }
    const github = fleet.roster.github.length;
    const cloudflare = fleet.roster.cloudflare.length;
    const local = decodeDelivered(delivery.githubToGithub, github * (github - 1));
    const remote = decodeDelivered(delivery.cloudflareToCloudflare, cloudflare * (cloudflare - 1));
    const outbound = decodeDelivered(delivery.githubToCloudflare, github * cloudflare);
    const inbound = decodeDelivered(delivery.cloudflareToGithub, github * cloudflare);
    if (local === undefined || remote === undefined || !outbound || inbound !== outbound || local % 2 || remote % 2) {
        return { passed: false, sent: undefined, received: undefined };
    }
    const sent = local + remote + outbound + inbound;
    const passed = receipts.passed && receipts.planned === fleet.total && receipts.ready === fleet.total &&
        receipts.invalidParticipants === 0 && receipts.unresolvedTargets === 0 && unavailableAgents.length === 0 &&
        commandOnly.length === 0 && sent >= 2 * (fleet.total - 1) &&
        countTargets(agents, fleet.roster.github, fleet.total) === local + outbound &&
        countTargets(agents, fleet.roster.cloudflare, fleet.total) === remote + inbound &&
        agents.length === fleet.total;
    return { passed, sent, received: sent };
}

function decodeDelivered(counts: JsonValue | undefined, maximum: number): number | undefined {
    if (!isJsonObject(counts)) {
        return undefined;
    }
    const { planned, sent, received, missing, duplicates } = counts;
    return typeof planned === 'number' && Number.isInteger(planned) && planned >= 0 && planned <= maximum &&
            sent === planned && received === planned && missing === 0 && duplicates === 0
        ? planned
        : undefined;
}

function countTargets(agents: readonly JsonValue[], provider: readonly string[], total: number): number | undefined {
    let targets = 0;
    for (const id of provider) {
        const sender = agents.find((agent) => isJsonObject(agent) && agent.agentId === id);
        if (
            !isJsonObject(sender) || typeof sender.targets !== 'number' || !Number.isInteger(sender.targets) ||
            sender.targets < 1 || sender.targets >= total || sender.noPeers !== false || sender.withoutResult !== 0 ||
            sender.notSent !== 0 || sender.sentWithoutReceipt !== 0
        ) {
            return undefined;
        }
        targets += sender.targets;
    }
    return targets;
}
