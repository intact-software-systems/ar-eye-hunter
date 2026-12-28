import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';
import { resolvePublicationWorkloadManifestPoint } from '../../../apps/rallar-black-box/src/hetzner/resolve-publication-workload-manifest-point.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../shared-test/rallar-bb-test/distributed-run.ts';
import type { ApiJsonValue } from '../../shared/api/api-json-value.ts';
import { toExactRun, toSeveralRoomVerdictInput, type RunEvidenceInput } from '../shared-test/alm-publication-workload/publication-workload-run-evidence.ts';

/** The first rung's steady state on `rtc`, whose gates pass a subscriber that got 570 of the 600 frames. */
export const STEADY_MANIFEST_NAME = '26-publication-workload-rtc-15-agent-5m-2hz.json';

const ROLLUP = {
    state: 'passed',
    ok: true,
    summary: {
        participants: 15,
        readyParticipants: 15,
        passedParticipants: 15,
        failedParticipants: 0,
        recipes: 15,
        passedRecipes: 15,
        failedRecipes: 0,
        groupAssertions: 0,
        passedGroupAssertions: 0,
        failedGroupAssertions: 0,
        blockingFailures: 0
    },
    failures: []
};

export function findManifest(name: string): RallarBlackBoxDistributedRunManifest {
    const entry = createHetznerDistributedManifestCatalog().find(({ filePath }) => filePath.endsWith(name));
    if (entry === undefined) {
        throw new Error(`The catalogue holds no ${name}.`);
    }
    return entry.manifest;
}

/** The manifest in a group and under a run id of its own, as the runner materializes it. */
export function toMaterialized(manifest: RallarBlackBoxDistributedRunManifest): RallarBlackBoxDistributedRunManifest {
    const text = JSON.stringify(manifest).replaceAll(`"${manifest.group.groupId}"`, '"run-7-room"');
    return { ...JSON.parse(text), distributedRunId: 'run-7' };
}

/** The files of a run of the manifest, one changed run a room, as the operator script exports them. */
export async function writeArtifacts(
    manifest: RallarBlackBoxDistributedRunManifest,
    change: (run: RunEvidenceInput, roomIndex: number) => RunEvidenceInput
) {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-publication-verdict-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const { parameters } = resolvePublicationWorkloadManifestPoint(manifest).fold((issue) => {
        throw new Error(issue);
    }, (point) => point);
    const { evidence } = toSeveralRoomVerdictInput(
        parameters.groups.map((_group, roomIndex) => change(toExactRun(parameters), roomIndex))
    );
    const artifactDir = path.join(directory, 'artifacts');
    const manifestPath = path.join(directory, 'manifest.json');
    await mkdir(artifactDir);
    await writeFile(manifestPath, JSON.stringify(manifest));
    await writeFile(
        path.join(artifactDir, 'distributed-run.json'),
        JSON.stringify({
            ...evidence.distributedRun,
            distributedRunId: manifest.distributedRunId,
            controlRunId: manifest.controlRunId,
            manifest,
            createdAtEpochMs: 1,
            updatedAtEpochMs: 2,
            targetAgentIds: evidence.distributedRun.commandLinks.map(({ agentId }) => agentId),
            rollup: ROLLUP
        })
    );
    await writeFile(path.join(artifactDir, 'results.jsonl'), toJournal(evidence.resultRows));
    await writeFile(path.join(artifactDir, 'events.jsonl'), toJournal(evidence.eventRows));
    return { artifactDir, manifestPath, outDir: path.join(artifactDir, 'analysis') };
}

function toJournal(rows: readonly ApiJsonValue[]): string {
    return rows.map((row) => `${JSON.stringify(row)}\n`).join('');
}
