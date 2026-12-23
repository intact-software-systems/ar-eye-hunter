import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { validateStateWriteArtifact } from '../../../../../apps/api-v1/scripts/perf/compare-api-v1-state-write-results.mjs';
import {
    poolApiV1StateWriteResults,
    poolApiV1StateWriteResultsForPositions
} from '../../../../../apps/api-v1/scripts/perf/pool-api-v1-state-write-results.mjs';
import { validateApiV1StateWriteEnvironment } from '../../../../../apps/api-v1/scripts/perf/validate-api-v1-state-write-environment.mjs';
import { writeApiV1StateWritePooledResults } from '../../../../../apps/api-v1/scripts/perf/write-api-v1-state-write-pooled-results.mjs';
import {
    createStateWritePerformanceArtifact,
    decodeStateWritePerformanceArtifact,
    type StateWritePerformanceArtifact,
    type StateWritePerformanceSample
} from './test-support/state-write-performance-artifact-fixture.ts';

const APPROVED_BASE_COMMIT = '52d973bb71dda2100455e8585a0a8f98d177bd13';
const CANDIDATE_COMMIT = 'c8b842cb5156ef231f68dd711700ae66ffda844c';
const IMAGE_HASH = '081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171';
const ARM64_IMAGE_ID = 'f961d097a9cedd37779baef1aab3fe87ef1c63b3b34d361f90a98ea5c9b77e56';
const ENVIRONMENT = (
    `image_ref=postgres@sha256:${IMAGE_HASH};image_id=sha256:${ARM64_IMAGE_ID};` +
    `repo_digest=postgres@sha256:${IMAGE_HASH};platform=linux;image_architecture=arm64;` +
    'image_os=linux;entrypoint=docker-entrypoint.sh;command=postgres -c autovacuum=off;' +
    'shm_size=268435456;memory=4294967296;memory_swap=4294967296;nano_cpus=4000000000;' +
    'cpu_period=0;cpu_quota=0;cpu_set=;server_version=16.14 (Debian 16.14-1.pgdg13+1);' +
    'autovacuum=off;track_counts=on;shared_buffers=16384;work_mem=4096;' +
    'maintenance_work_mem=65536;effective_cache_size=524288;random_page_cost=4;' +
    'effective_io_concurrency=1;synchronous_commit=on;fsync=on;full_page_writes=on;' +
    'max_wal_size=1024;checkpoint_timeout=300;jit=on;max_parallel_workers_per_gather=2;' +
    'host_architecture=arm64;node=v26.5.1;npm=11.17.0;bun=1.4.4;' +
    'docker=29.6.2 dfc4efb;' +
    'docker_compose=5.3.1;fresh_container=true;container_overlap_count=0;' +
    'benchmark_process_overlap_count=0;preflight_app_data_store_rows=0;' +
    'preflight_client_state_events_rows=0;preflight_group_state_events_rows=0;' +
    'preflight_resource_inbox_rows=0;preflight_resource_inbox_results_rows=0;' +
    'preflight_runtime_state_store_rows=0;preflight_automatic_maintenance_count=0;' +
    'postflight_automatic_maintenance_count=0;'
).replaceAll(';', '\n');

describe('API-v1 state-write captured image identity', () => {
    it('accepts the pinned OCI index with its actual amd64 image ID on an x64 host', () => {
        const captured = ENVIRONMENT
            .replace(`image_id=sha256:${ARM64_IMAGE_ID}`, 'image_id=sha256:c6199d53bd7eb16a9e9eab402cc677468b0b6ed584c2fff8f17e20dafbb43f36')
            .replace('image_architecture=arm64', 'image_architecture=amd64')
            .replace('host_architecture=arm64', 'host_architecture=x64');

        expect(validateApiV1StateWriteEnvironment(captured)).toEqual([]);
    });

    it('rejects a different image ID even when the pinned index digest matches', () => {
        const captured = ENVIRONMENT
            .replace(`image_id=sha256:${ARM64_IMAGE_ID}`, 'image_id=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');

        expect(validateApiV1StateWriteEnvironment(captured)).toContain(
            'environment record image_id does not match the pinned arm64 image'
        );
    });
});

/** Manifest position record emitted by createManifest in the api-v1 state-write pooler. */
interface PooledManifestPosition {
    readonly position: number;
    readonly role: 'approved-base' | 'candidate';
    readonly sourceName: string;
    readonly artifactSha256: string;
    readonly gitCommit: string;
    readonly generatedAt: string;
}

/** Mutable copy of a source-position descriptor, mutated into invalid shapes by the guard cases. */
interface MutableSourcePositionDescriptor {
    key: string;
    position: number;
    role: string;
}

interface ExplicitPositionFailureContext {
    readonly descriptors: MutableSourcePositionDescriptor[];
    readonly input: PoolingInput;
}

interface PooledWriterManifest {
    readonly outputs: {
        readonly approvedBase: { readonly path: string; readonly sha256: string; };
        readonly candidate: { readonly path: string; readonly sha256: string; };
    };
}

describe('API-v1 state-write order-balanced pooling', { timeout: 120_000 }, () => {
    it('pools A-B-B-A sources into validated 18-run artifacts without losing raw samples', () => {
        const input = createPoolingInput();
        const pooled = poolApiV1StateWriteResults(input);

        expect(validateStateWriteArtifact(pooled.approvedBase)).toEqual([]);
        expect(validateStateWriteArtifact(pooled.candidate)).toEqual([]);
        expect(pooled.approvedBase.measurement.measuredRuns).toBe(18);
        expect(pooled.candidate.measurement.measuredRuns).toBe(18);
        expect(
            pooled.manifest.positions.map(({ position, role }: PooledManifestPosition) => ({
                position,
                role
            }))
        ).toEqual([
            { position: 1, role: 'approved-base' },
            { position: 2, role: 'candidate' },
            { position: 3, role: 'candidate' },
            { position: 4, role: 'approved-base' }
        ]);
        expect(pooled.manifest.environmentSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(
            new Set(
                pooled.manifest.positions.map(
                    (position: PooledManifestPosition) => position.artifactSha256
                )
            ).size
        ).toBe(4);

        const sources = parseSources(input);
        expectSamplesPreserved(
            pooled.approvedBase,
            sources.approvedBaseFirst,
            sources.approvedBaseSecond
        );
        expectSamplesPreserved(pooled.candidate, sources.candidateFirst, sources.candidateSecond);
    });

    it('keeps the default A-B-B-A result exact through the explicit-position entry point', () => {
        const input = createPoolingInput();
        expect(poolApiV1StateWriteResultsForPositions(input, DEFAULT_SOURCE_POSITIONS)).toEqual(
            poolApiV1StateWriteResults(input)
        );
    });

    it('fails closed for every malformed explicit-position descriptor family', () => {
        for (const [expected, mutate] of explicitPositionFailures()) {
            const input = createPoolingInput();
            const descriptors: MutableSourcePositionDescriptor[] = structuredClone([
                ...DEFAULT_SOURCE_POSITIONS
            ]);
            mutate({ descriptors, input });
            expect(() => poolApiV1StateWriteResultsForPositions(input, descriptors)).toThrow(expected);
        }
    });

    it('rejects a source that the unchanged artifact validator rejects', () => {
        const input = createPoolingInput();
        const artifact = decodeStateWritePerformanceArtifact(
            input.sources.candidateFirst.artifactText
        );
        artifact.workloads[0].samples[0].durableEvidence.receipts.shift();
        input.sources.candidateFirst.artifactText = JSON.stringify(artifact);

        expect(() => poolApiV1StateWriteResults(input)).toThrow(
            /position 2 artifact validation failed/
        );
    });

    it('rejects reused artifacts, mismatched environments, wrong commits, and non-A-B-B-A time order', () => {
        const reused = createPoolingInput();
        reused.sources.candidateSecond.artifactText = reused.sources.candidateFirst.artifactText;
        expect(() => poolApiV1StateWriteResults(reused)).toThrow(/artifact hashes must be unique/);

        const environmentMismatch = createPoolingInput();
        environmentMismatch.sources.approvedBaseSecond.environmentText = environmentMismatch.sources.approvedBaseSecond.environmentText.replace(
            'server_version=16.14',
            'server_version=16.13'
        );
        expect(() => poolApiV1StateWriteResults(environmentMismatch)).toThrow(
            /environment records must match byte-for-byte/
        );

        const wrongCommit = createPoolingInput();
        wrongCommit.expectedCandidateCommit = APPROVED_BASE_COMMIT;
        expect(() => poolApiV1StateWriteResults(wrongCommit)).toThrow(/candidate commit/);

        const wrongOrder = createPoolingInput();
        const candidateSecond = decodeStateWritePerformanceArtifact(
            wrongOrder.sources.candidateSecond.artifactText
        );
        candidateSecond.generatedAt = '2026-08-01T00:01:30.000Z';
        wrongOrder.sources.candidateSecond.artifactText = JSON.stringify(candidateSecond);
        expect(() => poolApiV1StateWriteResults(wrongOrder)).toThrow(
            /generatedAt values must increase in A-B-B-A order/
        );
    });

    it('rejects byte-identical text that is not the required PostgreSQL environment record', () => {
        const input = createPoolingInput();
        for (const source of Object.values(input.sources)) {
            source.environmentText = 'not-postgres\n';
        }

        expect(() => poolApiV1StateWriteResults(input)).toThrow(
            /environment record fields must match the governed schema/
        );
    });

    it('rejects incompatible same-role metadata and duplicate raw command identities', () => {
        const metadataMismatch = createPoolingInput();
        const approvedBaseSecond = decodeStateWritePerformanceArtifact(
            metadataMismatch.sources.approvedBaseSecond.artifactText
        );
        approvedBaseSecond.regressionReasons = [
            { workload: 'shared', metric: 'sql.statements', reason: 'metadata mismatch probe fixture' }
        ];
        metadataMismatch.sources.approvedBaseSecond.artifactText = JSON.stringify(approvedBaseSecond);
        expect(() => poolApiV1StateWriteResults(metadataMismatch)).toThrow(
            /approved-base artifact metadata must match/
        );

        const unknownMetadata = createPoolingInput();
        const sourceWithUnknownMetadata = decodeStateWritePerformanceArtifact(
            unknownMetadata.sources.approvedBaseSecond.artifactText
        );
        Reflect.set(sourceWithUnknownMetadata, 'uncheckedMetadata', 'must not be dropped');
        unknownMetadata.sources.approvedBaseSecond.artifactText = JSON.stringify(sourceWithUnknownMetadata);
        expect(() => poolApiV1StateWriteResults(unknownMetadata)).toThrow(
            /artifact fields must match the governed schema/
        );

        const duplicateCommands = createPoolingInput();
        const candidateSecond = decodeStateWritePerformanceArtifact(
            duplicateCommands.sources.candidateSecond.artifactText
        );
        const candidateFirst = decodeStateWritePerformanceArtifact(
            duplicateCommands.sources.candidateFirst.artifactText
        );
        candidateSecond.workloads = candidateFirst.workloads;
        candidateSecond.generatedAt = '2026-08-01T00:03:00.000Z';
        duplicateCommands.sources.candidateSecond.artifactText = JSON.stringify(candidateSecond);
        expect(() => poolApiV1StateWriteResults(duplicateCommands)).toThrow(
            /raw command IDs must be unique across pooled sources/
        );
    });

    it('writes complete pooled artifacts and exact hashes within a 768 MiB CLI heap', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'rallar-state-write-pooling-'));
        try {
            const input = createPoolingInput();
            const expected = poolApiV1StateWriteResults(input);
            const paths = await writeSourceFiles(directory, input);
            const approvedBaseOut = join(directory, 'approved-base-pooled.json');
            const candidateOut = join(directory, 'candidate-pooled.json');
            const manifestOut = join(directory, 'manifest.json');
            await promisify(execFile)(process.execPath, [
                '--max-old-space-size=768',
                'apps/api-v1/scripts/perf/write-api-v1-state-write-pooled-results.mjs',
                ...toWriterArguments(paths, { approvedBaseOut, candidateOut, manifestOut })
            ]);

            const approvedBaseText = await readFile(approvedBaseOut, 'utf8');
            const candidateText = await readFile(candidateOut, 'utf8');
            const manifest = decodePooledWriterManifest(await readFile(manifestOut, 'utf8'));
            expect(approvedBaseText).toBe(`${JSON.stringify(expected.approvedBase)}\n`);
            expect(candidateText).toBe(`${JSON.stringify(expected.candidate)}\n`);
            expect(validateStateWriteArtifact(JSON.parse(approvedBaseText))).toEqual([]);
            expect(validateStateWriteArtifact(JSON.parse(candidateText))).toEqual([]);
            expect(manifest.outputs).toEqual({
                approvedBase: { path: approvedBaseOut, sha256: sha256(approvedBaseText) },
                candidate: { path: candidateOut, sha256: sha256(candidateText) }
            });
        }
        finally {
            await rm(directory, { recursive: true, force: true });
        }
    });

    it('rejects aliased evidence paths before writing any pooled output', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'rallar-state-write-pooling-alias-'));
        try {
            const paths = await writeSourceFiles(directory, createPoolingInput());
            const aliasedOut = join(directory, 'aliased.json');
            const manifestOut = join(directory, 'manifest.json');
            await expect(
                writeApiV1StateWritePooledResults(
                    toWriterArguments(paths, {
                        approvedBaseOut: aliasedOut,
                        candidateOut: aliasedOut,
                        manifestOut
                    })
                )
            ).rejects.toThrow(/source, environment, output, and manifest paths must be distinct/);
            await expect(access(aliasedOut)).rejects.toThrow();
        }
        finally {
            await rm(directory, { recursive: true, force: true });
        }
    });

    it.each(['symbolic', 'hard'])('rejects %s-link evidence aliases', async (linkKind) => {
        const directory = await mkdtemp(join(tmpdir(), `rallar-state-write-pooling-${linkKind}-`));
        try {
            const paths = await writeSourceFiles(directory, createPoolingInput());
            const sourcePath = paths.approvedBaseFirst.artifact;
            const sourceBefore = await readFile(sourcePath, 'utf8');
            const aliasedOut = join(directory, 'aliased.json');
            if (linkKind === 'symbolic') {
                await symlink(sourcePath, aliasedOut);
            }
            else {
                await link(sourcePath, aliasedOut);
            }
            await expect(
                writeApiV1StateWritePooledResults(
                    toWriterArguments(paths, {
                        approvedBaseOut: aliasedOut,
                        candidateOut: join(directory, 'candidate.json'),
                        manifestOut: join(directory, 'manifest.json')
                    })
                )
            ).rejects.toThrow(/source, environment, output, and manifest paths must be distinct/);
            expect(await readFile(sourcePath, 'utf8')).toBe(sourceBefore);
        }
        finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
});

interface PoolingSourceText {
    artifactText: string;
    environmentText: string;
    sourceName: string;
}
interface PoolingInput {
    expectedApprovedBaseCommit: string;
    expectedCandidateCommit: string;
    sources: Record<string, PoolingSourceText>;
}
const DEFAULT_SOURCE_POSITIONS = [
    { key: 'approvedBaseFirst', position: 1, role: 'approved-base' },
    { key: 'candidateFirst', position: 2, role: 'candidate' },
    { key: 'candidateSecond', position: 3, role: 'candidate' },
    { key: 'approvedBaseSecond', position: 4, role: 'approved-base' }
] as const;
function explicitPositionFailures(): readonly [
    RegExp,
    (context: ExplicitPositionFailureContext) => void
][] {
    return [
        [/dense four-entry array/, ({ descriptors }) => delete descriptors[1]],
        [/fields must be exactly/, ({ descriptors }) => Reflect.set(descriptors[0], 'extra', true)],
        [
            /fields must be exactly/,
            ({ descriptors }) => Reflect.deleteProperty(descriptors[0], 'key')
        ],
        [/key must be non-empty/, ({ descriptors }) => (descriptors[0].key = '')],
        [/keys must be unique/, ({ descriptors }) => (descriptors[1].key = descriptors[0].key)],
        [/positions must be 1, 2, 3, 4/, ({ descriptors }) => descriptors.reverse()],
        [/positions must be 1, 2, 3, 4/, ({ descriptors }) => (descriptors[0].position = 2)],
        [
            /two approved-base and two candidate/,
            ({ descriptors }) => (descriptors[1].role = 'approved-base')
        ],
        [/role is unsupported/, ({ descriptors }) => (descriptors[0].role = 'unsupported')],
        [
            /position 4 source is incomplete/,
            ({ input }) => Reflect.deleteProperty(input.sources, 'approvedBaseSecond')
        ],
        [/generatedAt values must increase in explicit position order/, makeThirdSourceTooEarly]
    ];
}
function makeThirdSourceTooEarly({ input }: ExplicitPositionFailureContext): void {
    const source = decodeStateWritePerformanceArtifact(input.sources.candidateSecond.artifactText);
    source.generatedAt = '2026-08-01T00:01:30.000Z';
    input.sources.candidateSecond.artifactText = JSON.stringify(source);
}
function createPoolingInput(): PoolingInput {
    return {
        expectedApprovedBaseCommit: APPROVED_BASE_COMMIT,
        expectedCandidateCommit: CANDIDATE_COMMIT,
        sources: Object.fromEntries(Object.entries(VALID_SOURCES).map(([key, source]) => [key, { ...source }]))
    };
}
/** The four valid sources, about 58 MB of text each, built once: every input copies the records and shares the text. */
const VALID_SOURCES: Readonly<Record<string, Readonly<PoolingSourceText>>> = {
    approvedBaseFirst: createSource({
        artifactId: 'a1',
        gitCommit: APPROVED_BASE_COMMIT,
        time: '00:01:00'
    }),
    candidateFirst: createSource({
        artifactId: 'b2',
        gitCommit: CANDIDATE_COMMIT,
        time: '00:02:00'
    }),
    candidateSecond: createSource({
        artifactId: 'b3',
        gitCommit: CANDIDATE_COMMIT,
        time: '00:03:00'
    }),
    approvedBaseSecond: createSource({
        artifactId: 'a4',
        gitCommit: APPROVED_BASE_COMMIT,
        time: '00:04:00'
    })
};
interface CreateSourceInput {
    readonly artifactId: string;
    readonly gitCommit: string;
    readonly time: string;
}
function createSource(input: CreateSourceInput): PoolingSourceText {
    const { artifactId, gitCommit, time } = input;
    return {
        artifactText: JSON.stringify(
            createStateWritePerformanceArtifact({
                artifactId,
                generatedAt: `2026-08-01T${time}.000Z`,
                gitCommit,
                measuredRuns: 9
            })
        ),
        environmentText: ENVIRONMENT,
        sourceName: `${artifactId}.json`
    };
}
function parseSources(input: PoolingInput): Record<string, StateWritePerformanceArtifact> {
    return Object.fromEntries(
        Object.entries(input.sources).map(([name, source]) => [
            name,
            decodeStateWritePerformanceArtifact(source.artifactText)
        ])
    );
}
function expectSamplesPreserved(
    pooled: StateWritePerformanceArtifact,
    first: StateWritePerformanceArtifact,
    second: StateWritePerformanceArtifact
): void {
    for (const pooledWorkload of pooled.workloads) {
        const sourceSamples = [first, second].flatMap(
            (artifact) => {
                const workload = artifact.workloads.find(
                    (candidate) => candidate.name === pooledWorkload.name
                );
                if (!workload) {
                    throw new Error(`Expected ${pooledWorkload.name} source workload`);
                }
                return workload.samples;
            }
        );
        expect(pooledWorkload.samples.map(withoutRunIndex)).toEqual(sourceSamples.map(withoutRunIndex));
        expect(pooledWorkload.samples.map((sample) => sample.runIndex)).toEqual(
            Array.from({ length: 18 }, (_, index) => index)
        );
    }
}
function withoutRunIndex(
    sample: StateWritePerformanceSample
): Omit<StateWritePerformanceSample, 'runIndex'> {
    const { runIndex: _runIndex, ...preserved } = sample;
    return preserved;
}

async function writeSourceFiles(
    directory: string,
    input: PoolingInput
): Promise<Record<string, { artifact: string; environment: string; }>> {
    const entries = await Promise.all(
        Object.entries(input.sources).map(async ([key, source]) => {
            const artifact = join(directory, `${key}.json`);
            const environment = join(directory, `${key}.environment.txt`);
            await Promise.all([
                writeFile(artifact, source.artifactText),
                writeFile(environment, source.environmentText)
            ]);
            return [key, { artifact, environment }] as const;
        })
    );
    return Object.fromEntries(entries);
}

interface WriterOutputPaths {
    readonly approvedBaseOut: string;
    readonly candidateOut: string;
    readonly manifestOut: string;
}
function toWriterArguments(
    paths: Record<string, { artifact: string; environment: string; }>,
    output: WriterOutputPaths
): string[] {
    return [
        `--expected-approved-base-commit=${APPROVED_BASE_COMMIT}`,
        `--expected-candidate-commit=${CANDIDATE_COMMIT}`,
        `--approved-base-first=${paths.approvedBaseFirst.artifact}`,
        `--candidate-first=${paths.candidateFirst.artifact}`,
        `--candidate-second=${paths.candidateSecond.artifact}`,
        `--approved-base-second=${paths.approvedBaseSecond.artifact}`,
        `--approved-base-first-environment=${paths.approvedBaseFirst.environment}`,
        `--candidate-first-environment=${paths.candidateFirst.environment}`,
        `--candidate-second-environment=${paths.candidateSecond.environment}`,
        `--approved-base-second-environment=${paths.approvedBaseSecond.environment}`,
        `--approved-base-out=${output.approvedBaseOut}`,
        `--candidate-out=${output.candidateOut}`,
        `--manifest-out=${output.manifestOut}`
    ];
}
function sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

function decodePooledWriterManifest(text: string): PooledWriterManifest {
    const value = decodeJsonWireValue(JSON.parse(text), 'Pooled writer manifest');
    if (!isObject(value) || !isObject(value.outputs)) {
        throw new TypeError('Pooled writer manifest outputs are missing');
    }
    const approvedBase = value.outputs.approvedBase;
    const candidate = value.outputs.candidate;
    if (!isOutputRecord(approvedBase) || !isOutputRecord(candidate)) {
        throw new TypeError('Pooled writer manifest output records are malformed');
    }
    return { outputs: { approvedBase, candidate } };
}

function isOutputRecord(
    value: JsonWireValue
): value is JsonWireObject & { readonly path: string; readonly sha256: string; } {
    return isObject(value) && typeof value.path === 'string' && typeof value.sha256 === 'string';
}

function isObject(value: JsonWireValue): value is JsonWireObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
