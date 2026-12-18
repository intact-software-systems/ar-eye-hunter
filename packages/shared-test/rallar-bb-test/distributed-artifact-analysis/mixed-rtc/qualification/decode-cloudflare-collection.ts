import { jsonEquals } from '../../../../../shared/repository/state-utils.ts';
import { Either } from '../../../../../shared/resilience/Either.ts';
import type { JsonValue } from '../../../../json-compare/compare-json-values.ts';

import { decodeFleetObservations } from '../compute-fleet-replay.ts';
import type { MixedRoster } from '../compute-mixed-fleet.ts';
import type { MixedRtcObservation } from '../compute-mixed-rtc-receipts.ts';
import { isJsonObject } from '../decode-mixed-rtc-evidence.ts';

export interface CloudflareRead {
    /** One-based position in the combined roster, matching the generated test label. */
    readonly observer: number;
    readonly status: 'success' | 'empty' | 'failed' | 'invalid' | 'interrupted';
    readonly samples: number;
}

export interface CloudflareCollection {
    readonly runId: string;
    readonly observations: readonly MixedRtcObservation[];
    readonly cloudflareReads: readonly CloudflareRead[];
}

interface CloudflareCollectionSummary {
    readonly cloudflareReads: readonly CloudflareRead[];
    readonly cloudflareCollectionComplete: boolean;
}

export function summarizeCloudflareReads(cloudflareReads: readonly CloudflareRead[]): CloudflareCollectionSummary {
    return {
        cloudflareReads,
        cloudflareCollectionComplete: cloudflareReads.every(({ status }) => status === 'success' || status === 'empty')
    };
}

export function decodeCloudflareCollection(
    runId: string,
    roster: MixedRoster,
    artifact: JsonValue
): Either<string, CloudflareCollectionSummary> {
    if (!isJsonObject(artifact) || artifact.runId !== runId || !Array.isArray(artifact.cloudflareReads)) {
        return Either.ofLeft('Missing Cloudflare reads or unrelated run');
    }
    const observations = decodeFleetObservations(artifact.observations, roster.cloudflare);
    if (!observations || artifact.cloudflareReads.length !== roster.cloudflare.length) {
        return Either.ofLeft('Invalid Cloudflare observations or roster');
    }
    const cloudflareReads: CloudflareRead[] = [];
    for (const [index, agentId] of roster.cloudflare.entries()) {
        const read = artifact.cloudflareReads[index];
        const observer = roster.github.length + index + 1;
        const samples = observations.filter((sample) => sample.agentId === agentId).length;
        if (!isJsonObject(read) || !isReadStatus(read.status, samples)) {
            return Either.ofLeft('Invalid Cloudflare read outcome');
        }
        if (cloudflareReads.at(-1)?.status === 'interrupted' && read.status !== 'interrupted') {
            return Either.ofLeft('Cloudflare collection cannot resume after cancellation');
        }
        cloudflareReads.push({ observer, status: read.status, samples });
    }
    if (!jsonEquals(artifact, { runId, observations, cloudflareReads })) {
        return Either.ofLeft('Unexpected Cloudflare fields or inconsistent read counts');
    }
    return Either.ofRight(summarizeCloudflareReads(cloudflareReads));
}

function isReadStatus(status: JsonValue | undefined, samples: number): status is CloudflareRead['status'] {
    // A partially malformed read can retain validated samples without qualifying the cohort.
    return status === 'invalid' || (samples > 0
        ? status === 'success'
        : status === 'empty' || status === 'failed' || status === 'interrupted');
}
