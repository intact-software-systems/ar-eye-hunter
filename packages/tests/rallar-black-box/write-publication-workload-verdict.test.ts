import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import {
    PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES,
    writePublicationWorkloadVerdict
} from '../../../apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts';
import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';
import { PUBLICATION_WORKLOAD_HOSTED_POINTS } from '../../../apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts';
import { resolvePublicationWorkloadManifestPoint } from '../../../apps/rallar-black-box/src/hetzner/resolve-publication-workload-manifest-point.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../shared-test/rallar-bb-test/distributed-run.ts';
import type { ApiJsonValue } from '../../shared/api/api-json-value.ts';
import {
    toDiagnosticRow,
    toExactRun,
    toSentAtApiEpochMs,
    toSeveralRoomVerdictInput,
    type RunEvidenceInput
} from '../shared-test/alm-publication-workload/publication-workload-run-evidence.ts';
import {
    materializeCommittedHetznerManifest,
    MATERIALIZED_MANIFEST_PATH,
    toDecodedHetznerManifest
} from './hetzner-manifest-test-materialization.ts';

/** The first rung's steady state on `rtc`, whose gates pass a subscriber that got 570 of the 600 frames. */
const MANIFEST_NAME = '26-publication-workload-rtc-15-agent-5m-2hz.json';

const FIVE_ROOMS_MANIFEST_NAME = '34-publication-workload-rtc-five-rooms-50-agent-5m-2hz.json';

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

function findManifest(name: string): RallarBlackBoxDistributedRunManifest {
    const entry = createHetznerDistributedManifestCatalog().find(({ filePath }) => filePath.endsWith(name));
    if (entry === undefined) {
        throw new Error(`The catalogue holds no ${name}.`);
    }
    return entry.manifest;
}

/** The manifest in a group and under a run id of its own, as the runner materializes it. */
function toMaterialized(manifest: RallarBlackBoxDistributedRunManifest): RallarBlackBoxDistributedRunManifest {
    const text = JSON.stringify(manifest).replaceAll(`"${manifest.group.groupId}"`, '"run-7-room"');
    return { ...JSON.parse(text), distributedRunId: 'run-7' };
}

/** Manifest 34 as the runner's own materializer gives it to a run in a group of its own. */
async function materializeFiveRooms(): Promise<RallarBlackBoxDistributedRunManifest> {
    const { outcome, writtenTextByPath } = await materializeCommittedHetznerManifest({
        filePath: `apps/rallar-black-box/manifests/hetzner/${FIVE_ROOMS_MANIFEST_NAME}`,
        agentSource: 'hetzner',
        operatorPhase: 'full',
        roomId: '',
        principalsText: undefined
    });
    expect(outcome.left).toBeUndefined();
    return toDecodedHetznerManifest(writtenTextByPath.get(MATERIALIZED_MANIFEST_PATH)!);
}

/** A room's group and the four after it, as the materializer names them. */
function toFiveRooms(group: RallarBlackBoxDistributedRunManifest['group']): readonly RallarBlackBoxDistributedRunManifest['group'][] {
    return ['', '-2', '-3', '-4', '-5'].map((suffix) => ({ ...group, groupId: `${group.groupId}${suffix}` }));
}

/** The files of a run of the manifest, one changed run a room, as the operator script exports them. */
async function writeArtifacts(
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

/** As `18-fault-api-replica.sh` writes it. */
function toFaultRecordText(stopRequestedAtEpochMs: number, outcome: string): string {
    return JSON.stringify({
        unit: 'rallar-api-v1-2.service',
        port: 8081,
        holdSeconds: 30,
        stopMode: 'graceful',
        stopRequestedAtEpochMs,
        stoppedAtEpochMs: stopRequestedAtEpochMs + 100,
        startedAtEpochMs: stopRequestedAtEpochMs + 30_100,
        healthyAtEpochMs: outcome === 'recovered' ? stopRequestedAtEpochMs + 32_000 : null,
        outcome
    });
}

async function readRecord(outDir: string, fileName: string): Promise<ApiJsonValue> {
    return JSON.parse(await readFile(path.join(outDir, fileName), 'utf8'));
}

describe('publication workload verdict command', () => {
    it('passes an exact run of a materialized manifest and writes its record, figures and summary', async () => {
        const input = await writeArtifacts(toMaterialized(findManifest(MANIFEST_NAME)), (run) => run);
        expect((await writePublicationWorkloadVerdict(input)).outcome).toBe('passed');
        expect(await readRecord(input.outDir, 'publication-workload-verdict.json')).toMatchObject({
            outcome: 'passed',
            rooms: [{ group: { groupId: 'run-7-room' } }]
        });
        expect(await readRecord(input.outDir, 'publication-workload-figures.json')).toMatchObject({
            configured: { plan: { frameCount: 600 } },
            measured: { published: { admittedFrames: 600 } }
        });
        expect(await readFile(path.join(input.outDir, 'publication-workload-verdict.md'), 'utf8')).toContain('**PASSED**');
    });

    it('fails a run the manifest\'s own gates pass: one subscriber got 599 of the 600 frames', async () => {
        const input = await writeArtifacts(findManifest(MANIFEST_NAME), (run) => ({
            ...run,
            arrivedSeqs: { ...run.arrivedSeqs, 'agent-9': run.arrivedSeqs['agent-9'].filter((seq) => seq !== 312) }
        }));
        const verdict = await writePublicationWorkloadVerdict(input);
        expect(verdict).toMatchObject({
            outcome: 'failed',
            failures: ['agent-9 lost 1 of the 600 frames of agent-1 it was owed: 312']
        });
    });

    it('fails a run of the five rooms of manifest 34 for the one frame one subscriber of the third room missed, and for nothing else', async () => {
        const manifest = await materializeFiveRooms();
        const input = await writeArtifacts(manifest, (run, roomIndex) =>
            roomIndex !== 2 ? run : {
                ...run,
                arrivedSeqs: { ...run.arrivedSeqs, 'agent-9': run.arrivedSeqs['agent-9'].filter((seq) => seq !== 312) }
            });
        await writePublicationWorkloadVerdict(input);
        expect(await readRecord(input.outDir, 'publication-workload-verdict.json')).toMatchObject({
            outcome: 'failed',
            failures: ['agent-of-third-9 lost 1 of the 600 frames of agent-of-third-1 it was owed: 312'],
            rooms: toFiveRooms(manifest.group).map((group) => ({ group }))
        });
    });

    it('calls a journal cut in the middle of a line, a missing one and another run\'s artifacts unusable', async () => {
        const manifest = findManifest(MANIFEST_NAME);
        const cut = await writeArtifacts(manifest, (run) => run);
        const eventsPath = path.join(cut.artifactDir, 'events.jsonl');
        await writeFile(eventsPath, (await readFile(eventsPath, 'utf8')).slice(0, 100_000));
        expect(await writePublicationWorkloadVerdict(cut)).toMatchObject({ outcome: 'unusable', runState: 'passed' });
        expect(await readFile(path.join(cut.outDir, 'publication-workload-verdict.md'), 'utf8')).toContain('**UNUSABLE EVIDENCE**');
        await rm(eventsPath);
        expect(await writePublicationWorkloadVerdict(cut)).toMatchObject({ outcome: 'unusable' });

        const other = await writeArtifacts(manifest, (run) => run);
        await writeFile(other.manifestPath, JSON.stringify(toMaterialized(manifest)));
        expect(await writePublicationWorkloadVerdict(other)).toMatchObject({ outcome: 'unusable' });
        expect(await readRecord(other.outDir, 'publication-workload-verdict.json')).toMatchObject({ outcome: 'unusable' });
    });

    it('fails a run that itself failed, whatever its artifacts lack, and writes no figures', async () => {
        const manifest = findManifest(MANIFEST_NAME);
        const stopped = await writeArtifacts(manifest, (run) => ({
            ...run,
            state: 'failed',
            stoppedAgentIds: ['agent-9'],
            arrivedSeqs: { ...run.arrivedSeqs, 'agent-9': run.arrivedSeqs['agent-9'].filter((seq) => seq !== 312) }
        }));
        await writePublicationWorkloadVerdict(stopped);
        expect(await readRecord(stopped.outDir, 'publication-workload-verdict.json')).toMatchObject({
            outcome: 'failed',
            evidence: 'incomplete',
            missingSoFar: expect.arrayContaining([expect.objectContaining({ subscriberAgentId: 'agent-9', missingFrames: 1 })])
        });
        await expect(readRecord(stopped.outDir, 'publication-workload-figures.json')).rejects.toThrow('ENOENT');

        await rm(path.join(stopped.artifactDir, 'events.jsonl'));
        expect(await writePublicationWorkloadVerdict(stopped)).toMatchObject({
            outcome: 'failed',
            failures: ['the distributed run ended failed, not passed'],
            evidenceIssues: [expect.stringContaining('events.jsonl cannot be read')],
            missingSoFar: [],
            notCompared: ['every publisher and subscriber: an artifact cannot be read']
        });
        const markdown = await readFile(path.join(stopped.outDir, 'publication-workload-verdict.md'), 'utf8');
        expect(markdown).toContain('- every publisher and subscriber: an artifact cannot be read');
        expect(markdown).not.toContain('results are whole');
        await writeFile(stopped.manifestPath, JSON.stringify(toMaterialized(manifest)));
        expect(await writePublicationWorkloadVerdict(stopped)).toMatchObject({ outcome: 'unusable' });
    });

    it('judges a manifest that stops a replica by the fault\'s record, and calls a run without a usable one void', async () => {
        const manifest = findManifest('32-publication-workload-rtc-replica-fault-15-agent-5m-2hz.json');
        const stopRequestedAtEpochMs = toSentAtApiEpochMs(120);
        const toSocketRow = (atEpochMs: number, isOpen: boolean) =>
            toDiagnosticRow('agent-9', atEpochMs, 'ws.lifecycle', { kind: isOpen ? 'open' : 'close', status: { sessionId: 'session-9', isOpen } });
        const input = await writeArtifacts(manifest, (run) => ({
            ...run,
            extraRows: {
                'agent-9': [
                    toSocketRow(stopRequestedAtEpochMs - 60_000, true),
                    toSocketRow(stopRequestedAtEpochMs + 20, false),
                    toSocketRow(stopRequestedAtEpochMs + 620, true)
                ]
            }
        }));
        const recordPath = path.join(input.artifactDir, 'api-replica-fault.json');
        const record = toFaultRecordText(stopRequestedAtEpochMs, 'recovered');

        expect(await writePublicationWorkloadVerdict(input)).toMatchObject({
            outcome: 'unusable',
            issues: [expect.stringContaining('void, to be run again: api-replica-fault.json cannot be read')]
        });
        await writeFile(recordPath, record.slice(0, 90));
        expect((await writePublicationWorkloadVerdict(input)).outcome).toBe('unusable');
        await writeFile(recordPath, toFaultRecordText(stopRequestedAtEpochMs, 'interrupted'));
        expect(await writePublicationWorkloadVerdict(input)).toMatchObject({
            outcome: 'unusable',
            issues: ['void, to be run again: the fault\'s record says interrupted']
        });

        await writeFile(recordPath, record);
        await writePublicationWorkloadVerdict(input);
        expect(await readRecord(input.outDir, 'publication-workload-verdict.json')).toMatchObject({
            outcome: 'passed',
            replicaFault: { stopRequestedAtEpochMs, droppedSessions: [{ agentId: 'agent-9', awayMs: 600 }] }
        });

        await writeFile(recordPath, toFaultRecordText(stopRequestedAtEpochMs, 'unhealthy'));
        expect(await writePublicationWorkloadVerdict(input)).toMatchObject({
            outcome: 'failed',
            failures: [expect.stringContaining('rallar-api-v1-2.service did not come back')]
        });
    });

    it('calls a run of such a manifest unusable where its artifacts cannot be read, and says where to fetch them again', async () => {
        const manifest = findManifest('33-publication-workload-rtc-with-ws-fallback-replica-fault-15-agent-5m-2hz.json');
        const input = await writeArtifacts(manifest, (run) => ({ ...run, state: 'failed' }));
        const recordPath = path.join(input.artifactDir, 'api-replica-fault.json');
        const fetchAgain = 'the artifacts cannot be read, so fetch them again and judge again: they may still be in ' +
            `/tmp/rallar-distributed-runs/${manifest.distributedRunId} on the API host`;
        const eventsIssue = expect.stringContaining('events.jsonl cannot be read');

        await writeFile(recordPath, toFaultRecordText(1, 'recovered'));
        await rm(path.join(input.artifactDir, 'events.jsonl'));
        expect(await writePublicationWorkloadVerdict(input))
            .toEqual({ outcome: 'unusable', runState: 'failed', issues: [fetchAgain, eventsIssue] });
        await writeFile(recordPath, toFaultRecordText(1, 'unhealthy'));
        expect(await writePublicationWorkloadVerdict(input))
            .toEqual({ outcome: 'unusable', runState: 'failed', issues: [fetchAgain, eventsIssue] });
        // A stop that was refused stays refused, whatever a second download brings.
        await writeFile(recordPath, toFaultRecordText(1, 'refused'));
        expect(await writePublicationWorkloadVerdict(input)).toMatchObject({
            outcome: 'unusable',
            issues: ['void, to be run again: the fault\'s record says refused']
        });

        await rm(input.artifactDir, { recursive: true });
        const verdict = await writePublicationWorkloadVerdict(input);
        expect(verdict).toMatchObject({ outcome: 'unusable', runState: null, issues: expect.arrayContaining([fetchAgain]) });
        expect(JSON.stringify(verdict)).not.toContain('void');
    });

    it('exits 0 for a pass alone, and tells a failed run from unusable evidence', () => {
        expect(PUBLICATION_WORKLOAD_VERDICT_EXIT_CODES).toEqual({ passed: 0, failed: 1, unusable: 2 });
    });
});

describe('publication workload manifest point', () => {
    it('reads each hosted manifest back to the point it was made from', () => {
        for (const { filePath, point } of PUBLICATION_WORKLOAD_HOSTED_POINTS) {
            expect(resolvePublicationWorkloadManifestPoint(findManifest(path.basename(filePath))).right, filePath).toEqual(point);
        }
    });

    it('gives the judge the five effective rooms of a materialized manifest 34', async () => {
        const manifest = await materializeFiveRooms();
        expect(manifest.group.groupId).toMatch(/^hetzner-run-[a-f0-9]{64}$/);
        expect(resolvePublicationWorkloadManifestPoint(manifest).right?.parameters.groups).toEqual(toFiveRooms(manifest.group));
    });

    it.each([
        ['one room fewer than its point', FIVE_ROOMS_MANIFEST_NAME, ['b', 'c', 'd'], 'names 4 rooms, and stretch-rung-rtc has 5'],
        ['one room more than its point', MANIFEST_NAME, ['b'], 'names 2 rooms, and first-rung-rtc has 1'],
        ['no list of the point\'s rooms', FIVE_ROOMS_MANIFEST_NAME, undefined, 'names 1 rooms, and stretch-rung-rtc has 5'],
        ['its rooms as one string', FIVE_ROOMS_MANIFEST_NAME, 'b,c,d,e', 'holds metadata.furtherRooms that is no list of room ids'],
        ['a room id that is no string', FIVE_ROOMS_MANIFEST_NAME, ['b', 'c', 'd', 5], 'holds metadata.furtherRooms that is no list of room ids'],
        ['a blank room id', FIVE_ROOMS_MANIFEST_NAME, ['b', 'c', 'd', ' '], 'holds metadata.furtherRooms that is no list of room ids'],
        ['an empty list', MANIFEST_NAME, [], 'holds metadata.furtherRooms that is no list of room ids']
    ])('refuses a manifest that names %s', (_case, name, furtherRooms, issue) => {
        const manifest = findManifest(name);
        expect(resolvePublicationWorkloadManifestPoint({ ...manifest, metadata: { ...manifest.metadata, furtherRooms } }).left)
            .toBe(`${manifest.distributedRunId} ${issue}`);
    });

    it('refuses a manifest of another family', () => {
        expect(resolvePublicationWorkloadManifestPoint(findManifest('01-health-2-agent.json')).left).toContain(
            'no manifest of the publication workload family'
        );
    });
});
