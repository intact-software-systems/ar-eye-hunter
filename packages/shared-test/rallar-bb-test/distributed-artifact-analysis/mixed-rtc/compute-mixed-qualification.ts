import { jsonEquals } from '../../../../shared/repository/state-utils.ts';
import type { JsonValue } from '../../../json-compare/compare-json-values.ts';
import type { RoomEntries } from '../room-entries/compute-room-entries.ts';
import { decodeRoomEntries } from '../room-entries/decode-room-entries.ts';

import { computeFleetIceReport } from './compute-fleet-ice-report.ts';
import { decodeFleetObservations } from './compute-fleet-replay.ts';
import type { IceRouteSummary } from './compute-ice-summary.ts';
import type { MixedFleet } from './compute-mixed-fleet.ts';
import type { MixedRtcObservation } from './compute-mixed-rtc-receipts.ts';
import { isJsonObject } from './decode-mixed-rtc-evidence.ts';
import { decodeGithubLocations, type GithubLocation } from './qualification/compute-github-shard-report.ts';
import { computeQualifiedDelivery, type QualifiedDelivery } from './qualification/compute-qualified-delivery.ts';
import type { FleetTiming } from './timing/compute-fleet-timing.ts';
import { decodeFleetTiming } from './timing/decode-fleet-timing.ts';

export interface QualificationEvidence {
    readonly runId: string;
    readonly fleet: MixedFleet;
    readonly outcome: JsonValue | undefined;
    readonly receipts: JsonValue | undefined;
    readonly ice: JsonValue | undefined;
    readonly cloudflare: readonly MixedRtcObservation[];
}

export interface MixedQualification {
    readonly githubPlacement: readonly GithubLocation[] | undefined;
    readonly timing: FleetTiming | undefined;
    readonly controller: boolean | undefined;
    readonly runnerCleanup: boolean | undefined;
    readonly delivery: QualifiedDelivery | undefined;
    /** Absent for 1+1, whose receipt is another one and states none. */
    readonly roomEntries: RoomEntries | undefined;
    readonly sampled: number;
    readonly measured: number;
    readonly routes: readonly IceRouteSummary[];
    readonly stopReason: 'controller' | 'cleanup' | 'evidence' | 'delivery' | 'ice' | 'joins' | undefined;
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
    const fromReceipts = decodeRunnerIce(evidence, 'receipts');
    const fromArtifact = fleet.total === 2 ? undefined : decodeRunnerIce(evidence, 'ice');
    const github = fromArtifact ?? fromReceipts;
    const consistent = fleet.total === 2
        ? evidence.ice === undefined
        : fromArtifact && jsonEquals(fromReceipts, fromArtifact);
    const ice = computeFleetIceReport(runId, fleet.roster, [...github ?? [], ...cloudflare]);
    const { sampled, measured } = ice.coverage;
    const delivery = matching ? computeQualifiedDelivery(fleet, matching) : undefined;
    const timing = fleet.total === 2 ? undefined : decodeFleetTiming(matching?.timing, fleet.total);
    const githubPlacement = decodeGithubLocations(fleet.roster, runner);
    const summary = {
        githubPlacement,
        controller,
        runnerCleanup,
        delivery,
        roomEntries: decodeRoomEntries(matching?.roomEntries),
        sampled,
        measured,
        routes: ice.routes,
        timing
    };
    if (controller === false) {
        return { ...summary, stopReason: 'controller' };
    }
    if (runnerCleanup === false) {
        return { ...summary, stopReason: 'cleanup' };
    }
    if (
        !runner || !githubPlacement || !controller || !runnerCleanup || runner.throttled !== false ||
        runner.collectionFailure !== undefined ||
        runner.providerHttpStatus !== undefined || !matching || !fromReceipts || !delivery || !consistent
    ) {
        return { ...summary, stopReason: 'evidence' };
    }
    if (!delivery.passed) {
        return { ...summary, stopReason: 'delivery' };
    }
    if (measured !== fleet.total) {
        return { ...summary, stopReason: 'ice' };
    }
    if (runner.stage !== 'complete') {
        return { ...summary, stopReason: 'evidence' };
    }
    return {
        ...summary,
        stopReason: fleet.total === 2 || meetsJoinCriteria(fleet, summary.roomEntries) ? undefined : 'joins'
    };
}

/** The Joins row of the pass criteria in `scripts/hosted-rallar/mixed-rtc/README.md`. */
function meetsJoinCriteria(fleet: MixedFleet, roomEntries: RoomEntries | undefined): boolean {
    const answered503 = roomEntries?.noted.filter((agent) => agent.answered503 > 0);
    return roomEntries?.agentsWithJoin === fleet.total && answered503 !== undefined &&
        answered503.length * 5 <= fleet.total && answered503.every((agent) => agent.answered503 === 1);
}

function decodeRunnerIce(
    evidence: QualificationEvidence,
    source: 'receipts' | 'ice'
): MixedRtcObservation[] | undefined {
    const { runId, fleet } = evidence;
    const report = evidence[source];
    if (!isJsonObject(report) || report.runId !== runId) {
        return undefined;
    }
    const samples = decodeFleetObservations(report.observations, fleet.roster.github);
    if (!samples || !jsonEquals(report.observations, samples)) {
        return undefined;
    }
    if (fleet.total === 2) {
        return samples;
    }
    const expected = computeFleetIceReport(runId, fleet.roster, samples);
    if (source === 'ice') {
        return jsonEquals(report, expected) ? samples : undefined;
    }
    return jsonEquals(report.coverage, expected.coverage) && jsonEquals(report.routes, expected.routes)
        ? samples
        : undefined;
}
