import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
    describe,
    expect,
    it
} from 'vitest';

import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';

import vitestConfig from '../../../vitest.config.ts';

interface WorkflowStep {
    readonly run?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string>>;
    readonly if?: string;
}

interface MatrixShare {
    readonly carrier?: string;
    readonly families?: string;
    readonly id?: string;
    readonly scope?: string;
    readonly shard?: string;
}

interface WorkflowMatrix {
    readonly carrier?: readonly string[];
    readonly shard?: readonly string[];
    readonly include?: readonly MatrixShare[];
}

interface WorkflowService {
    readonly image: string;
}

interface WorkflowJob {
    readonly 'continue-on-error'?: boolean;
    readonly if?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly services?: Readonly<Record<string, WorkflowService>>;
    readonly steps: readonly WorkflowStep[];
    readonly strategy?: Readonly<{ matrix: WorkflowMatrix; }>;
}

interface WorkflowDocument {
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

interface PackageManifest {
    readonly scripts: Readonly<Record<string, string>>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const scripts = (JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as PackageManifest).scripts;
const releaseGate = load(
    readFileSync(path.join(repoRoot, '.github/workflows/release-gate.yml'), 'utf8')
) as WorkflowDocument;
const gamesReleaseGate = load(
    readFileSync(path.join(repoRoot, '.github/workflows/games-release-gate.yml'), 'utf8')
) as WorkflowDocument;
const blockingLanes = [...Object.values(releaseGate.jobs), ...Object.values(gamesReleaseGate.jobs)];
const laneScripts = blockingLanes.flatMap((job) => job.steps.flatMap(toNpmScripts));

describe('Release Gate lanes', () => {
    it('has only blocking lanes, so a caller waits for exactly what it depends on', () => {
        expect(blockingLanes.length).toBeGreaterThan(0);
        expect(blockingLanes.filter((job) => job['continue-on-error'] === true)).toEqual([]);
    });

    it('runs every suite that npm run test:ci composes', () => {
        const invoked = new Set(laneScripts.flatMap(toLeafScripts));
        // test:unit runs as one Vitest project per lane; the next test proves that split is complete.
        const required = toLeafScripts('test:ci').filter((leaf) => leaf !== 'test:unit');

        expect(required.length).toBeGreaterThan(0);
        expect(required.filter((leaf) => !invoked.has(leaf))).toEqual([]);
    });

    it('runs every Vitest project in exactly one lane', () => {
        const laneProjects = laneScripts.flatMap(
            (name) => [...(scripts[name] ?? '').matchAll(/vitest run --project (\S+)/gu)].map((match) => match[1])
        );

        expect(laneProjects.toSorted()).toEqual(toVitestProjectNames().toSorted());
    });

    it('keeps the static checks, builds and Postgres suites beside the test lanes', () => {
        const laneRuns = blockingLanes.flatMap((job) => job.steps.map((step) => step.run ?? '')).join('\n');

        expect(laneScripts).toEqual(expect.arrayContaining([
            'typecheck',
            'check:test-reachability',
            'build:ar-eye-hunter-v1',
            'build:relic-hunters-v1',
            'build:rallar',
            'db:migrate',
            'test:postgres:integration',
            'test:rallar:full-stack:postgres:rest',
            'test:rallar:full-stack:postgres:control',
            'test:api-v1:black-box:postgres:view-push',
            'test:api-v1:black-box:postgres:ordering',
            'test:api-v1:black-box:postgres:group-delta',
            'test:api-v1:black-box:postgres:auth-logout'
        ]));
        for (
            const bunCheck of [
                'npm --workspace @ar-eye-hunter/shared-test run check',
                '(cd apps/api-v1 && bunx tsc -p tsconfig.json --noEmit)',
                '(cd apps/rallar-black-box-control-server && bunx tsc -p tsconfig.json --noEmit)',
                '(cd apps/ar-eye-hunter-server-v1 && bunx tsc -p tsconfig.json --noEmit)',
                '(cd apps/relic-hunter-server-v1 && bunx tsc -p tsconfig.json --noEmit)'
            ]
        ) {
            expect(laneRuns).toContain(bunCheck);
        }
    });

    it('runs the api-v1 Bun test files in four workers that each keep one global, then the receipts latency test alone', () => {
        // That test asserts a 5000 ms HTTP allowance under its own fourteen-receiver load, so it must not share cores.
        const parallelLeg =
            'cd apps/api-v1 && bun test --timeout=240000 --parallel=4 --no-isolate --path-ignore-patterns=\'**/native-receiver-receipts.test.ts\' test/';
        const aloneLeg = 'bun test --timeout=240000 test/db/native-receiver-receipts.test.ts';

        expect(scripts['test:bun:platform']).toContain(`${parallelLeg} && ${aloneLeg} && cd ../rallar-black-box-control-server`);
        expect(scripts['test:bun:platform']).not.toMatch(/ --isolate\b/u);
    });

    it('runs every blocking lane with the in-memory configuration profile and no credential secret', () => {
        for (const job of blockingLanes) {
            expect(job.env?.RALLAR_API_CONFIGURATION_PROFILE).toBe('prod-in-memory');
            expect(job.env).not.toHaveProperty('RALLAR_AUTH_CREDENTIAL_SECRET');
        }
    });

    it('runs every share of a sharded lane exactly once', () => {
        const shardedLanes = Object.entries(releaseGate.jobs).filter(([, job]) => toShares(job).length > 0);

        expect(shardedLanes.map(([laneName]) => laneName).toSorted()).toEqual(['black-box', 'e2e-recipe-console', 'unit']);
        expect(releaseGate.jobs.unit.steps.map((step) => step.run)).toContain('npm run test:unit:main -- --shard=${{ matrix.shard }}');
        for (const [, job] of shardedLanes) {
            const shares = toShares(job).map((share) => share.split('/').map(Number));
            const count = shares[0][1];

            expect(count).toBeGreaterThan(1);
            expect(shares.map(([, shareCount]) => shareCount)).toEqual(shares.map(() => count));
            expect(shares.map(([index]) => index).toSorted()).toEqual(Array.from({ length: count }, (_, offset) => offset + 1));
        }
    });

    it('runs the ALM smoke lane once per carrier, not as shares of one run', () => {
        const matrix = releaseGate.jobs['alm-smoke'].strategy?.matrix;

        expect(matrix?.carrier).toEqual(ALM_CONFORMANCE_CARRIERS);
        expect(matrix?.shard).toBeUndefined();
        expect(matrix?.include).toBeUndefined();
    });

    it('runs the ALM full scope only when its caller asks, over ws, the one required carrier, in two legs by family', () => {
        const lane = releaseGate.jobs['alm-full'];
        const legs = lane.strategy?.matrix.include ?? [];

        expect(lane.if).toBe('${{ inputs.alm_full_scope }}');
        expect(legs.map((leg) => leg.carrier)).toEqual(['ws', 'ws']);
        expect(new Set(legs.map((leg) => leg.families)).size).toBe(legs.length);
        expect(legs.filter((leg) => leg.shard !== undefined)).toEqual([]);
        expect(lane.services?.postgres?.image).toBe('postgres:16');
    });

    it('runs the standard black-box shares and the cluster profile in separate lanes', () => {
        const lane = releaseGate.jobs['black-box'];
        const includes = lane.strategy?.matrix.include ?? [];
        const [runStep] = lane.steps.filter((step) => step.uses === './.github/actions/api-v1-black-box-test');

        expect(includes.filter((share) => share.scope === 'cluster')).toHaveLength(1);
        expect(includes.filter((share) => share.scope === 'standard' && share.shard)).toHaveLength(includes.length - 1);
        expect(new Set(includes.map((share) => share.id)).size).toBe(includes.length);
        // Each lane has its own runner and database, so only the artifact directory needs the lane id.
        expect(runStep.with?.scope).toBe('${{ matrix.scope }}');
        expect(runStep.with?.shard).toBe('${{ matrix.shard }}');
        expect(runStep.with?.['artifact-dir']).toContain('${{ matrix.id }}');
        // Recipes build their app, workspace and group ids from the run id, and the group admission
        // limiter cuts its keys at 160 characters. A longer run id merges every principal of a group into
        // one limiter, so the shares must not add their lane id to it.
        expect(runStep.with?.['run-id']).toBe('${{ github.run_id }}-${{ github.run_attempt }}-postgres');
    });

    it('keeps Postgres presence expiry last, and twice, in a lane with its own Postgres', () => {
        const postgresLanes = blockingLanes.filter((job) => job.steps.flatMap(toNpmScripts).includes('test:postgres:presence-expiry'));

        expect(postgresLanes).toHaveLength(1);
        const [lane] = postgresLanes;
        const commands = lane.steps.flatMap(toNpmScripts);

        expect(lane.services?.postgres?.image).toBe('postgres:16');
        expect(commands.slice(-2)).toEqual(['test:postgres:presence-expiry', 'test:postgres:presence-expiry']);
        expect(commands).toContain('test:postgres:integration');
    });

    it('executes both live browser suites against fresh Postgres and checks every listed case after the run', () => {
        const lane = releaseGate.jobs['e2e-live-recipes'];
        const command = scripts['test:rallar:full-stack:postgres:distributed'];
        const collection = lane.steps.find((step) => step.run?.includes('--list --reporter=json'));
        const execution = lane.steps.find((step) => step.run?.includes('--reporter=line,json'));
        const verification = lane.steps.find((step) => step.run?.includes('check:test-reachability:playwright'));

        expect(lane.services?.postgres?.image).toBe('postgres:16');
        expect(lane.env?.RALLAR_BLACK_BOX_API_MODE).toBe('postgres');
        for (const flag of ['RALLAR_BLACK_BOX_FULL_STACK', 'RALLAR_BLACK_BOX_DISTRIBUTED_RECIPES', 'RALLAR_BLACK_BOX_REQUIRE_FRESH_POSTGRES_API']) {
            expect(command).toContain(`${flag}=1`);
        }
        for (const file of ['full-stack-distributed-recipes.spec.ts', 'full-stack-recipe-console-monitor.spec.ts']) {
            expect(command).toContain(`tests/playwright/rallar-black-box/${file}`);
            expect(verification?.run).toContain(`--require-file tests/playwright/rallar-black-box/${file}`);
        }
        expect(command).not.toContain('--grep');
        expect(collection?.run).toContain('npm run test:rallar:full-stack:postgres:distributed');
        expect(execution?.run).toContain('npm run test:rallar:full-stack:postgres:distributed');
        expect(execution?.run).toContain('--workers=1 --retries=0');
        expect(verification?.if).toBe('always()');
        expect(verification?.run).toContain(`--listed ${collection?.env?.PLAYWRIGHT_JSON_OUTPUT_FILE}`);
        expect(verification?.run).toContain(`--executed ${execution?.env?.PLAYWRIGHT_JSON_OUTPUT_FILE}`);
        expect(lane.steps.some((step) => step.uses === 'actions/upload-artifact@v7' && step.if === 'always()')).toBe(true);
    });
});

function toShares(job: WorkflowJob): string[] {
    const matrix = job.strategy?.matrix;
    return [...(matrix?.shard ?? []), ...(matrix?.include ?? []).map((share) => share.shard ?? '')].filter((share) => share !== '');
}

function toNpmScripts(step: WorkflowStep): string[] {
    return [...(step.run ?? '').matchAll(/npm run ([\w:-]+)/gu)].map((match) => match[1]);
}

// A script made only of chained `npm run` calls stands for its members; any other script is a leaf.
function toLeafScripts(name: string): string[] {
    const script = scripts[name] ?? '';
    const members = [...script.matchAll(/npm run ([\w:-]+)/gu)].map((match) => match[1]);
    const onlyChains = script.replaceAll(/npm run [\w:-]+/gu, '').replaceAll('&&', '').trim() === '';

    return onlyChains && members.length > 0 ? members.flatMap(toLeafScripts) : [name];
}

function toVitestProjectNames(): string[] {
    return (vitestConfig.test?.projects ?? []).map((project) => {
        if (typeof project !== 'object' || project instanceof Promise || typeof project.test?.name !== 'string') {
            throw new TypeError('Every Vitest project must be an inline configuration with a string name.');
        }
        return project.test.name;
    });
}
