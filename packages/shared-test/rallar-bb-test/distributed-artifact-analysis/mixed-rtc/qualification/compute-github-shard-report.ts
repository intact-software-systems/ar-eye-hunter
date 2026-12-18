import { jsonEquals } from '../../../../../shared/repository/state-utils.ts';
import type { JsonComparisonObject, JsonValue } from '../../../../json-compare/compare-json-values.ts';

import { computeFleetIceReport, type FleetIceReport } from '../compute-fleet-ice-report.ts';
import { decodeFleetObservations } from '../compute-fleet-replay.ts';
import {
    computeGithubShardCount,
    MIXED_GITHUB_SHARD_SIZE,
    type MixedRoster
} from '../compute-mixed-fleet.ts';
import type { MixedRtcObservation } from '../compute-mixed-rtc-receipts.ts';
import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';

import { decodeNetworkPlacement, type NetworkPlacement } from './decode-network-placement.ts';

interface GithubAssignment {
    readonly shardIndex: number;
    readonly agentIds: readonly string[];
}

interface GithubPlacement extends GithubAssignment, NetworkPlacement {}

export interface GithubLocation extends NetworkPlacement {
    readonly shardIndex: number;
    readonly count: number;
}

export interface GithubShardEvidence {
    readonly outcome: JsonComparisonObject | undefined;
    readonly ice: JsonComparisonObject | undefined;
}

interface GithubShardReport {
    readonly githubPlacement: readonly GithubPlacement[];
    readonly failedShards: readonly number[];
    readonly cleanup: boolean;
    readonly ice: FleetIceReport;
}

export function computeGithubPlacement(roster: MixedRoster): GithubAssignment[] {
    const count = computeGithubShardCount(roster.github.length);
    const size = count === 1 ? roster.github.length : MIXED_GITHUB_SHARD_SIZE;
    return Array.from({ length: count }, (_, index) => ({
        shardIndex: index + 1,
        agentIds: roster.github.slice(index * size, (index + 1) * size)
    }));
}

function decodePlacement(value: JsonValue | undefined, assignment: GithubAssignment): GithubPlacement | undefined {
    if (
        !isJsonObject(value) || value.shardIndex !== assignment.shardIndex ||
        !jsonEquals(value.agentIds, assignment.agentIds)
    ) {
        return undefined;
    }
    const placement = decodeNetworkPlacement(value);
    return placement && { ...assignment, ...placement };
}

export function decodeGithubLocations(
    roster: MixedRoster,
    runner: JsonComparisonObject | undefined
): GithubLocation[] | undefined {
    const assignments = computeGithubPlacement(roster);
    const locations = runner?.githubPlacement;
    if (assignments.length === 1 && locations === undefined) {
        return [{ shardIndex: 1, count: roster.github.length, country: 'unknown', edge: 'unknown' }];
    }
    if (
        !Array.isArray(locations) || locations.length !== assignments.length ||
        (assignments.length > 1 && !jsonEquals(runner?.failedShards, []))
    ) {
        return undefined;
    }
    const result: GithubLocation[] = [];
    for (const assignment of assignments) {
        const placement = decodePlacement(locations[assignment.shardIndex - 1], assignment);
        if (!placement) {
            return undefined;
        }
        const { shardIndex, agentIds, country, edge } = placement;
        result.push({ shardIndex, count: agentIds.length, country, edge });
    }
    return result;
}

export function computeGithubShardReport(
    runId: string,
    roster: MixedRoster,
    shards: readonly GithubShardEvidence[]
): GithubShardReport {
    const githubPlacement: GithubPlacement[] = [];
    const failedShards: number[] = [];
    const observations: MixedRtcObservation[] = [];
    let cleanup = true;
    for (const placement of computeGithubPlacement(roster)) {
        const { shardIndex, agentIds } = placement;
        const { outcome, ice } = shards[shardIndex - 1] ?? {};
        const jobs = outcome?.githubPlacement;
        const observed = Array.isArray(jobs) && jobs.length === 1 ? decodePlacement(jobs[0], placement) : undefined;
        if (
            !outcome || outcome.runId !== runId || outcome.github !== roster.github.length ||
            outcome.cloudflare !== roster.cloudflare.length || outcome.cloudflareOwner !== 'cli' ||
            !observed
        ) {
            failedShards.push(shardIndex);
            cleanup = false;
            continue;
        }
        githubPlacement.push(observed);
        cleanup = cleanup && outcome.cleanup === true;
        const samples = decodeFleetObservations(ice?.observations, agentIds);
        const report = samples && computeFleetIceReport(runId, roster, samples);
        if (!report || !jsonEquals(ice, report)) {
            failedShards.push(shardIndex);
            continue;
        }
        observations.push(...report.observations);
        if (
            report.coverage.measured !== agentIds.length || outcome.stage !== 'complete' ||
            outcome.controllerSucceeded !== true || outcome.cleanup !== true || outcome.throttled !== false ||
            outcome.collectionFailure !== undefined || outcome.providerHttpStatus !== undefined
        ) {
            failedShards.push(shardIndex);
        }
    }
    return { githubPlacement, failedShards, cleanup, ice: computeFleetIceReport(runId, roster, observations) };
}
