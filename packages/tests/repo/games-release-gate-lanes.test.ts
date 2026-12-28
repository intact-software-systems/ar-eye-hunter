import { load } from 'js-yaml';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import {
    describe,
    expect,
    it
} from 'vitest';

import fjordfallSmokeConfig from '../../../apps/fjordfall/smoke.config.ts';
import { toEvaluatedWorkflowText } from './to-evaluated-workflow-text.ts';

interface WorkflowStep {
    readonly env?: Readonly<Record<string, string>>;
    readonly shell?: string;
    readonly run?: string;
    readonly if?: string;
    readonly uses?: string;
    readonly with?: { readonly path?: string; };
    readonly 'continue-on-error'?: boolean;
}

interface BrowserMatrix {
    readonly lane?: readonly string[];
    readonly shard?: readonly number[];
    readonly include?: readonly { readonly lane: string; readonly shard: string; }[];
}

interface WorkflowJob {
    readonly name: string;
    readonly if?: string;
    readonly outputs?: Readonly<Record<string, string>>;
    readonly needs?: string | readonly string[];
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: {
        readonly 'fail-fast': boolean;
        readonly matrix: BrowserMatrix;
    };
}

interface WorkflowDocument {
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const fjordfallObservation = readWorkflow('fjordfall-browser-observation.yml');
const releaseGate = readWorkflow('release-gate.yml');
const gamesReleaseGate = readWorkflow('games-release-gate.yml');
const rooms = gamesReleaseGate.jobs['e2e-game-rooms'];

function toRunText(jobs: Readonly<Record<string, WorkflowJob>>): string {
    return Object.values(jobs).flatMap((job) => (job.steps ?? []).map((step) => step.run ?? '')).join('\n');
}

function isUpload(step: WorkflowStep): boolean {
    return step.uses?.startsWith('actions/upload-artifact@') === true;
}

function readWorkflow(filename: string): WorkflowDocument {
    const workflow = load(readFileSync(path.resolve(import.meta.dirname, '../../../.github/workflows', filename), 'utf8'));
    if (!workflow || typeof workflow !== 'object' || !('jobs' in workflow) || !workflow.jobs || typeof workflow.jobs !== 'object') {
        throw new Error(`Missing jobs in ${filename}`);
    }
    return workflow as WorkflowDocument;
}

describe('Games Release Gate lanes', () => {
    const gamesRun = toRunText(gamesReleaseGate.jobs);
    const platformRun = toRunText(releaseGate.jobs);

    it('owns the game builds and server checks and keeps them out of the platform gate', () => {
        for (
            const command of [
                'npm run build:ar-eye-hunter-v1',
                'npm run build:relic-hunters-v1',
                'npm --workspace rallar-table run build',
                '(cd apps/ar-eye-hunter-server-v1 && bunx tsc -p tsconfig.json --noEmit)',
                '(cd apps/relic-hunter-server-v1 && bunx tsc -p tsconfig.json --noEmit)'
            ]
        ) {
            expect(gamesRun).toContain(command);
            expect(platformRun).not.toContain(command);
        }
    });

    it.each([
        { job: gamesReleaseGate.jobs['fjordfall-smoke'], config: 'apps/fjordfall/smoke.config.ts' },
        {
            job: fjordfallObservation.jobs['fjordfall-browser-observation'],
            config: 'apps/fjordfall/playwright.config.ts'
        }
    ])('runs every shard of $config exactly once', ({ job, config }) => {
        const shards = job.strategy?.matrix.shard ?? [];
        expect(shards.length).toBeGreaterThan(1);
        expect(shards).toEqual(Array.from({ length: shards.length }, (_, index) => index + 1));
        expect(job.strategy?.['fail-fast']).toBe(false);
        expect(toRunText({ job })).toContain(`npx playwright test --config ${config}`);
        expect(toRunText({ job })).toContain('--shard=${{ matrix.shard }}/${{ strategy.job-total }}');
    });

    it('leaves the full Fjordfall suite to the nightly run', () => {
        expect(gamesRun).not.toContain('apps/fjordfall/playwright.config.ts');
    });

    it('names only spec files that exist in the Fjordfall smoke set', () => {
        const patterns = [fjordfallSmokeConfig.testMatch ?? []].flat().map(String);

        expect(patterns.length).toBeGreaterThan(0);
        expect(patterns.filter((pattern) => !existsSync(path.join(repoRoot, 'tests/playwright', pattern.replace('**/', ''))))).toEqual([]);
    });

    it.each(
        [
            ['false', 'true', true],
            ['true', 'false', true],
            ['true', 'true', true],
            ['false', 'false', false],
            ['false', '', true]
        ] as const
    )('admits games for other=%s and Fjordfall=%s', (other, fjordfall, expected) => {
        const branch = readWorkflow('branch-release-gate.yml');
        const gate = branch.jobs['game-changes'].outputs!.run_games;
        const steps = { detect: { outputs: { run_games: other } }, fjordfall: { outputs: { run_fjordfall: fjordfall } } };
        expect(String(runInNewContext(gate.slice(3, -2), { steps }))).toBe(String(expected));
    });

    it('selects Fjordfall and other game jobs independently', () => {
        for (const [name, job] of Object.entries(gamesReleaseGate.jobs)) {
            const input = name.startsWith('fjordfall-') ? 'run_fjordfall' : 'run_other_games';
            for (const selected of [true, false]) {
                const inputs = { run_fjordfall: !selected, run_other_games: !selected, [input]: selected };
                expect(runInNewContext(job.if?.slice(3, -2) ?? 'true', { inputs }), name).toBe(selected);
            }
        }
    });

    it('gives every Fjordfall browser command Mesa and a virtual display', () => {
        const jobs = { ...gamesReleaseGate.jobs, ...fjordfallObservation.jobs };
        const commands = Object.values(jobs).flatMap((job) => job.steps ?? []).filter((step) => step.run?.includes('playwright test --config apps/fjordfall/'));

        expect(commands).toHaveLength(3);
        for (const step of commands) {
            expect(step.shell).toBe('xvfb-run -a bash --noprofile --norc -eo pipefail {0}');
            expect(step.env?.FJORDFALL_CHROMIUM_RENDERER).toBe('mesa');
        }
    });

    it('keeps private Fjordfall room output out of release artifacts even after a failure', () => {
        const multiplayerSteps = gamesReleaseGate.jobs['fjordfall-multiplayer'].steps ?? [];
        expect(multiplayerSteps.filter(isUpload)).toEqual([]);
        for (const step of Object.values(gamesReleaseGate.jobs).flatMap((job) => job.steps ?? []).filter(isUpload)) {
            expect(step.with?.path).not.toContain('tmp/fjordfall-multiplayer');
        }
    });

    it('routes game Bun tests through the split script', () => {
        expect(gamesRun).toContain('npm run test:bun:games');
    });

    it('runs the supported game-room browser lanes once each outside the Table shards', () => {
        expect(rooms.strategy?.matrix.lane?.toSorted()).toEqual([
            'dropworks',
            'ar-eye',
            'relic',
            'relic-continuity',
            'move-together',
            'matchmaking',
            'ar-eye-tournaments',
            'relic-tournaments',
            'grumpy-town'
        ].toSorted());
    });

    it('runs each third of the Table suite once in a distinct single-worker job', () => {
        const tableSteps = rooms.steps?.filter((step) => step.run?.includes('apps/rallar-table/playwright.config.ts')) ?? [];
        expect(tableSteps.map((step) => step.if)).toEqual(['${{ matrix.lane == \'rallar-table\' }}']);

        const names = new Set<string>();
        const commands = (rooms.strategy?.matrix.include ?? []).map(({ lane, shard }) => {
            expect(lane).toBe('rallar-table');
            const values = { 'matrix.lane': lane, 'matrix.shard': shard };
            names.add(toEvaluatedWorkflowText(rooms.name, values));
            return toEvaluatedWorkflowText(tableSteps[0].run ?? '', values);
        });
        const command = 'npx playwright test --config apps/rallar-table/playwright.config.ts --workers=1';
        expect(commands.toSorted()).toEqual(
            ['1/3', '2/3', '3/3'].map((shard) => command + ' --shard=' + shard)
        );
        expect(names.size).toBe(commands.length);
    });

    it('observes two Grumpy Town files without letting them block the lane (D1211)', () => {
        const observed = rooms.steps?.filter((step) => step['continue-on-error']) ?? [];

        expect(observed.flatMap((step) => step.run?.match(/[\w-]+\.spec\.ts/g) ?? [])).toEqual([
            'online-host-loss.spec.ts',
            'online-realtime.spec.ts'
        ]);
    });

    it('keeps Rallar Table account and code snapshots out of game-room artifacts', () => {
        const steps = rooms.steps ?? [];
        const uploads = steps.filter(isUpload);
        const paths = uploads.flatMap((step) => step.with?.path?.trim().split('\n') ?? []);
        const snapshot = 'tmp/rallar-table-playwright/friend/error-context.md';

        expect(paths).toContain('tmp/dropworks-playwright');
        expect(paths.filter((pattern) => path.matchesGlob(snapshot, path.join(pattern, '**')))).toEqual([]);
    });
});
