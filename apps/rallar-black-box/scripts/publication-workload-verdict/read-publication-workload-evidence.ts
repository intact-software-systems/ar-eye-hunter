import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

import type { PublicationWorkloadComparedRun } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/agreement/compute-publication-workload-run-agreement.ts';
import type { PublicationWorkloadEvidence } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import type { ControlDistributedRunSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import { decodeControlDistributedRunSnapshot } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/decode-control-distributed-run-snapshot.ts';
import { decodeNonBlankText, decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

export interface PublicationWorkloadArtifactEvidence extends PublicationWorkloadEvidence {
    readonly distributedRun: ControlDistributedRunSnapshot;
}

export interface PublicationWorkloadUnreadableEvidence {
    /** `undefined` where the run's own file is among those that cannot be read. */
    readonly distributedRun: ControlDistributedRunSnapshot | undefined;
    readonly issues: readonly string[];
}

export type PublicationWorkloadApiBuilds = Pick<PublicationWorkloadComparedRun, 'apiBuilds' | 'isEveryApiBuildStated'>;

const REPLICA_FAULT_FILE = 'api-replica-fault.json';
const API_HOST_FIGURES_FILE = 'api-host-figures.json';

/**
 * A run's exported artifacts as the family's judge reads them. The left names each of the three files that is absent or
 * that holds something other than what the control server wrote, a line cut short among them.
 */
export async function readPublicationWorkloadEvidence(
    artifactDir: string
): Promise<Either<PublicationWorkloadUnreadableEvidence, PublicationWorkloadArtifactEvidence>> {
    const distributedRun = await readDistributedRun(path.join(artifactDir, 'distributed-run.json'));
    const resultRows = await readJournal(path.join(artifactDir, 'results.jsonl'));
    const eventRows = await readJournal(path.join(artifactDir, 'events.jsonl'));
    if (distributedRun.right === undefined || resultRows.right === undefined || eventRows.right === undefined) {
        return Either.ofLeft({
            distributedRun: distributedRun.right,
            issues: [distributedRun.left, resultRows.left, eventRows.left].filter((issue) => issue !== undefined)
        });
    }
    return Either.ofRight({
        distributedRun: distributedRun.right,
        resultRows: resultRows.right,
        eventRows: eventRows.right
    });
}

/** The record the run's operator leaves beside its artifacts; the left says why it cannot be read. */
export async function readPublicationWorkloadReplicaFaultRecord(
    artifactDir: string
): Promise<Either<string, ApiJsonValue>> {
    try {
        return Either.ofRight(JSON.parse(await readFile(path.join(artifactDir, REPLICA_FAULT_FILE), 'utf8')));
    }
    catch (error) {
        return Either.ofLeft(`${REPLICA_FAULT_FILE} cannot be read: ${toError(error).message}`);
    }
}

export async function readPublicationWorkloadApiBuilds(artifactDir: string): Promise<PublicationWorkloadApiBuilds> {
    try {
        const figures: ApiJsonValue = JSON.parse(
            await readFile(path.join(artifactDir, API_HOST_FIGURES_FILE), 'utf8')
        );
        return decodeApiBuilds(decodeRecord(figures).replicaBuilds);
    }
    catch {
        return { apiBuilds: [], isEveryApiBuildStated: false };
    }
}

/** The recorder writes `notRecorded` in place of one replica's build, or of all. */
function decodeApiBuilds(replicaBuilds: unknown): PublicationWorkloadApiBuilds {
    const { notRecorded, ...byUnit } = decodeRecord(replicaBuilds);
    const stated = Object.values(byUnit).map(decodeNonBlankText);
    const builds = stated.filter((build) => build !== undefined);
    return {
        apiBuilds: [...new Set(builds)],
        isEveryApiBuildStated: notRecorded === undefined && stated.length > 0 && builds.length === stated.length
    };
}

async function readDistributedRun(filePath: string): Promise<Either<string, ControlDistributedRunSnapshot>> {
    try {
        return decodeControlDistributedRunSnapshot(JSON.parse(await readFile(filePath, 'utf8')))
            .mapLeft((issue) => `${path.basename(filePath)} is no distributed run: ${issue}`);
    }
    catch (error) {
        return Either.ofLeft(`${path.basename(filePath)} cannot be read: ${toError(error).message}`);
    }
}

/** A journal of a long run is larger than one string should be, so it is read a line at a time. */
async function readJournal(filePath: string): Promise<Either<string, readonly ApiJsonValue[]>> {
    const rows: ApiJsonValue[] = [];
    try {
        for await (const line of createInterface({ input: createReadStream(filePath, 'utf8'), crlfDelay: Infinity })) {
            if (line.length > 0) {
                rows.push(JSON.parse(line));
            }
        }
        return Either.ofRight(rows);
    }
    catch (error) {
        return Either.ofLeft(
            `${path.basename(filePath)} cannot be read past its row ${rows.length}: ${toError(error).message}`
        );
    }
}
