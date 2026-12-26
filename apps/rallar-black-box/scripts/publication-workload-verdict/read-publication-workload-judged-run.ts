import { readFile } from 'node:fs/promises';

import { createPublicationWorkloadRecipes } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import {
    hasPublicationWorkloadRunFailed,
    NO_PUBLICATION_WORKLOAD_DELIVERY_SO_FAR,
    toPublicationWorkloadIncompleteVerdict
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-incomplete-verdict.ts';
import {
    computePublicationWorkloadVerdict,
    type PublicationWorkloadUnusableVerdict,
    type PublicationWorkloadVerdict
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import {
    computePublicationWorkloadReplicaFaultVerdict,
    toPublicationWorkloadVoidVerdict
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/compute-publication-workload-replica-fault-verdict.ts';
import {
    decodePublicationWorkloadReplicaFaultRecord,
    type PublicationWorkloadStoppedReplica
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/decode-publication-workload-replica-fault-record.ts';
import {
    decodePublicationWorkloadReplicaFault,
    type PublicationWorkloadReplicaFault
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/decode-publication-workload-replica-fault.ts';
import type { ControlDistributedRunSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import {
    decodeDistributedRunManifest,
    toDistributedRunManifestValidationText
} from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { resolvePublicationWorkloadManifestPoint } from '../../src/hetzner/resolve-publication-workload-manifest-point.ts';
import {
    readPublicationWorkloadEvidence,
    readPublicationWorkloadReplicaFaultRecord,
    type PublicationWorkloadUnreadableEvidence
} from './read-publication-workload-evidence.ts';

export interface PublicationWorkloadRunFiles {
    /** The directory a run's artifacts were exported or downloaded to. */
    readonly artifactDir: string;
    /** The manifest the run was started from, as materialized. */
    readonly manifestPath: string;
}

export interface PublicationWorkloadJudgedRun {
    readonly distributedRunId: string;
    readonly pointName: string;
    readonly verdict: PublicationWorkloadVerdict;
    /** None where an artifact cannot be read, which the verdict then says. */
    readonly eventRows: readonly ApiJsonValue[];
}

/** Judges a run of the family from its artifacts. It throws for a manifest that is none of the family's. */
export async function readPublicationWorkloadJudgedRun(
    { artifactDir, manifestPath }: PublicationWorkloadRunFiles
): Promise<PublicationWorkloadJudgedRun> {
    const manifest = await readManifest(manifestPath);
    const { name, parameters } = resolvePublicationWorkloadManifestPoint(manifest).fold((issue) => {
        throw new Error(issue);
    }, (point) => point);
    const { rooms } = createPublicationWorkloadRecipes(parameters).fold((issues) => {
        throw new Error(`The manifest's point is no point of the family: ${JSON.stringify(issues)}`);
    }, (recipes) => recipes);
    const fault = await readReplicaFault(artifactDir, manifest);
    const artifacts = await readPublicationWorkloadEvidence(artifactDir);
    const verdict = artifacts.fold<PublicationWorkloadVerdict>(
        (unreadable) => toUnreadableVerdict(unreadable, manifest, fault),
        (evidence) => {
            const issues = validateRunOfManifest(evidence.distributedRun, manifest);
            if (issues.length > 0) {
                return { outcome: 'unusable', runState: evidence.distributedRun.state, issues };
            }
            return fault === undefined
                ? computePublicationWorkloadVerdict({ parameters, rooms, evidence })
                : computePublicationWorkloadReplicaFaultVerdict(
                    { parameters, rooms, evidence },
                    decodeStoppedReplica(fault)
                );
        }
    );
    return {
        distributedRunId: manifest.distributedRunId,
        pointName: name,
        verdict,
        eventRows: artifacts.right?.eventRows ?? []
    };
}

interface ReplicaFaultEvidence {
    readonly planned: PublicationWorkloadReplicaFault;
    readonly record: Either<string, ApiJsonValue>;
}

/** `undefined` for a manifest that stops no replica. */
async function readReplicaFault(
    artifactDir: string,
    { metadata }: RallarBlackBoxDistributedRunManifest
): Promise<ReplicaFaultEvidence | undefined> {
    if (metadata.apiReplicaFault === undefined) {
        return undefined;
    }
    const planned = decodePublicationWorkloadReplicaFault(decodeJsonValue(metadata.apiReplicaFault)).fold((issue) => {
        throw new Error(issue);
    }, (fault) => fault);
    return { planned, record: await readPublicationWorkloadReplicaFaultRecord(artifactDir) };
}

/** The left says why the record shows no fault as planned. */
function decodeStoppedReplica(
    { planned, record }: ReplicaFaultEvidence
): Either<readonly string[], PublicationWorkloadStoppedReplica> {
    return record.flatMap<readonly string[], PublicationWorkloadStoppedReplica>(
        (issue) => Either.ofLeft([issue]),
        (value) => decodePublicationWorkloadReplicaFaultRecord(value, planned)
    );
}

function toUnreadableVerdict(
    { distributedRun, issues }: PublicationWorkloadUnreadableEvidence,
    manifest: RallarBlackBoxDistributedRunManifest,
    fault: ReplicaFaultEvidence | undefined
): PublicationWorkloadVerdict {
    const runState = distributedRun?.state ?? null;
    const mismatch = validateRunOfManifest(distributedRun, manifest);
    if (mismatch.length > 0) {
        return { outcome: 'unusable', runState, issues: [...mismatch, ...issues] };
    }
    if (fault !== undefined) {
        return toUnreadableFaultVerdict({ runState, issues, fault, distributedRunId: manifest.distributedRunId });
    }
    return runState !== null && hasPublicationWorkloadRunFailed(runState)
        ? toPublicationWorkloadIncompleteVerdict({
            runState,
            evidenceIssues: issues,
            soFar: NO_PUBLICATION_WORKLOAD_DELIVERY_SO_FAR,
            recordings: null
        })
        : { outcome: 'unusable', runState, issues };
}

interface UnreadableFaultRun {
    readonly runState: PublicationWorkloadUnusableVerdict['runState'];
    readonly issues: readonly string[];
    readonly fault: ReplicaFaultEvidence;
    readonly distributedRunId: string;
}

/**
 * Artifacts that were not downloaded whole are no reason to run again, and a fault record that is missing beside them may
 * only be missing with them. A record that can be read and shows no fault makes the run void all the same.
 */
function toUnreadableFaultVerdict(
    { runState, issues, fault, distributedRunId }: UnreadableFaultRun
): PublicationWorkloadUnusableVerdict {
    const reasons = decodeStoppedReplica(fault).left;
    const recordIssue = fault.record.left;
    if (reasons !== undefined && recordIssue === undefined) {
        return toPublicationWorkloadVoidVerdict(runState, reasons);
    }
    return {
        outcome: 'unusable',
        runState,
        issues: [
            'the artifacts cannot be read, so fetch them again and judge again: they may still be in ' +
            `/tmp/rallar-distributed-runs/${distributedRunId} on the API host`,
            ...issues,
            ...(recordIssue === undefined ? [] : [recordIssue])
        ]
    };
}

/** A run that failed says nothing of the manifest's own run where it is another one. */
function validateRunOfManifest(
    distributedRun: ControlDistributedRunSnapshot | undefined,
    manifest: RallarBlackBoxDistributedRunManifest
): readonly string[] {
    return distributedRun === undefined || distributedRun.distributedRunId === manifest.distributedRunId
        ? []
        : [`the artifacts are of ${distributedRun.distributedRunId}, and the manifest is of ${manifest.distributedRunId}`];
}

async function readManifest(manifestPath: string): Promise<RallarBlackBoxDistributedRunManifest> {
    return decodeDistributedRunManifest(JSON.parse(await readFile(manifestPath, 'utf8'))).fold((issues) => {
        throw new Error(toDistributedRunManifestValidationText(issues));
    }, (manifest) => manifest);
}
