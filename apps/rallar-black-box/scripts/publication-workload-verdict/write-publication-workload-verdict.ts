import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createPublicationWorkloadRecipes } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import {
    hasPublicationWorkloadRunFailed,
    NO_PUBLICATION_WORKLOAD_DELIVERY_SO_FAR,
    toPublicationWorkloadIncompleteVerdict
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-incomplete-verdict.ts';
import {
    computePublicationWorkloadVerdict,
    type PublicationWorkloadVerdict
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import {
    computePublicationWorkloadReplicaFaultVerdict,
    toPublicationWorkloadVoidVerdict
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/compute-publication-workload-replica-fault-verdict.ts';
import type { PublicationWorkloadRecoveredReplica } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/decode-publication-workload-replica-fault-record.ts';
import { decodePublicationWorkloadReplicaFault } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/decode-publication-workload-replica-fault.ts';
import { toPublicationWorkloadVerdictMarkdown } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-verdict-markdown.ts';
import type { ControlDistributedRunSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import {
    decodeDistributedRunManifest,
    toDistributedRunManifestValidationText
} from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { resolvePublicationWorkloadManifestPoint } from '../../src/hetzner/resolve-publication-workload-manifest-point.ts';
import {
    readPublicationWorkloadEvidence,
    readPublicationWorkloadReplicaFaultRecord,
    type PublicationWorkloadUnreadableEvidence
} from './read-publication-workload-evidence.ts';

export interface WritePublicationWorkloadVerdictInput {
    /** The directory a run's artifacts were exported or downloaded to. */
    readonly artifactDir: string;
    /** The manifest the run was started from, as materialized. */
    readonly manifestPath: string;
    readonly outDir: string;
}

/** 0 for a pass alone. Evidence of a run that did not fail and cannot be judged is told apart from a failed run. */
export const PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES: Readonly<Record<PublicationWorkloadVerdict['outcome'], number>> =
    {
        passed: 0,
        failed: 1,
        unusable: 2
    };

/**
 * Judges a run of the family from its artifacts, and writes `publication-workload-verdict.json` and `.md` and, where the
 * evidence gave them, `publication-workload-figures.json`. It throws for a manifest that is none of the family's.
 */
export async function writePublicationWorkloadVerdict(
    input: WritePublicationWorkloadVerdictInput
): Promise<PublicationWorkloadVerdict> {
    const manifest = await readManifest(input.manifestPath);
    const verdict = await judgeArtifacts(input.artifactDir, manifest);
    await mkdir(input.outDir, { recursive: true });
    if (verdict.outcome !== 'unusable' && verdict.evidence === 'whole') {
        const { figures, ...record } = verdict;
        await writeRecord(input.outDir, 'publication-workload-verdict.json', record);
        await writeRecord(input.outDir, 'publication-workload-figures.json', figures);
    }
    else {
        await writeRecord(input.outDir, 'publication-workload-verdict.json', verdict);
    }
    await writeFile(
        path.join(input.outDir, 'publication-workload-verdict.md'),
        toPublicationWorkloadVerdictMarkdown(verdict)
    );
    return verdict;
}

async function judgeArtifacts(
    artifactDir: string,
    manifest: RallarBlackBoxDistributedRunManifest
): Promise<PublicationWorkloadVerdict> {
    const { parameters } = resolvePublicationWorkloadManifestPoint(manifest).fold((issue) => {
        throw new Error(issue);
    }, (point) => point);
    const { rooms } = createPublicationWorkloadRecipes(parameters).fold((issues) => {
        throw new Error(`The manifest's point is no point of the family: ${JSON.stringify(issues)}`);
    }, (recipes) => recipes);
    const replica = await readReplicaFault(artifactDir, manifest);
    return (await readPublicationWorkloadEvidence(artifactDir)).fold<PublicationWorkloadVerdict>(
        (unreadable) => toUnreadableVerdict(unreadable, manifest, replica),
        (evidence) => {
            const issues = validateRunOfManifest(evidence.distributedRun, manifest);
            if (issues.length > 0) {
                return { outcome: 'unusable', runState: evidence.distributedRun.state, issues };
            }
            return replica === undefined
                ? computePublicationWorkloadVerdict({ parameters, rooms, evidence })
                : computePublicationWorkloadReplicaFaultVerdict({ parameters, rooms, evidence }, replica);
        }
    );
}

type ReplicaFaultRecord = Either<readonly string[], PublicationWorkloadRecoveredReplica>;

/** `undefined` for a manifest that stops no replica. */
async function readReplicaFault(
    artifactDir: string,
    { metadata }: RallarBlackBoxDistributedRunManifest
): Promise<ReplicaFaultRecord | undefined> {
    if (metadata.apiReplicaFault === undefined) {
        return undefined;
    }
    const planned = decodePublicationWorkloadReplicaFault(decodeJsonValue(metadata.apiReplicaFault)).fold((issue) => {
        throw new Error(issue);
    }, (fault) => fault);
    return await readPublicationWorkloadReplicaFaultRecord(artifactDir, planned);
}

/** Without every artifact no dropped session can be shown, so a run whose replica was stopped is void. */
function toUnreadableVerdict(
    { distributedRun, issues }: PublicationWorkloadUnreadableEvidence,
    manifest: RallarBlackBoxDistributedRunManifest,
    replica: ReplicaFaultRecord | undefined
): PublicationWorkloadVerdict {
    const runState = distributedRun?.state ?? null;
    const mismatch = validateRunOfManifest(distributedRun, manifest);
    if (mismatch.length > 0) {
        return { outcome: 'unusable', runState, issues: [...mismatch, ...issues] };
    }
    if (replica !== undefined) {
        return toPublicationWorkloadVoidVerdict(runState, [...(replica.left ?? []), ...issues]);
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

async function writeRecord(outDir: string, fileName: string, record: object): Promise<void> {
    await writeFile(path.join(outDir, fileName), `${JSON.stringify(record, null, 2)}\n`);
}

function readRequiredArgument(args: readonly string[], name: string): string {
    const index = args.indexOf(name);
    const value = index === -1 ? undefined : args[index + 1];
    if (value === undefined || value.startsWith('--')) {
        throw new Error(
            'Usage: npx tsx apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts ' +
                '--artifact-dir <dir> --manifest <file> --out-dir <dir>'
        );
    }
    return value;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    try {
        const args = process.argv.slice(2);
        const outDir = readRequiredArgument(args, '--out-dir');
        const verdict = await writePublicationWorkloadVerdict({
            artifactDir: readRequiredArgument(args, '--artifact-dir'),
            manifestPath: readRequiredArgument(args, '--manifest'),
            outDir
        });
        console.log(`Publication workload verdict: ${verdict.outcome}; wrote ${outDir}`);
        process.exitCode = PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES[verdict.outcome];
    }
    catch (error) {
        console.error(toError(error).message);
        process.exitCode = PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES.unusable;
    }
}
