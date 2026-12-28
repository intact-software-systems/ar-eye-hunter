import { load } from 'js-yaml';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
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

interface WorkflowJob {
    readonly name: string;
    readonly if?: string;
    readonly outputs?: Readonly<Record<string, string>>;
    readonly needs?: string | readonly string[];
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: Readonly<{ 'fail-fast': boolean; matrix: Readonly<{ shard?: readonly (number | string)[]; }>; }>;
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

    it('runs only the game lanes', () => {
        expect(Object.keys(gamesReleaseGate.jobs).toSorted()).toEqual([
            'bun-games',
            'checks-games',
            'e2e-game-rooms',
            'e2e-rallar-table',
            'fjordfall-multiplayer',
            'fjordfall-smoke'
        ]);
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

    it('runs each third of the Table suite once in a distinct single-worker job', () => {
        const table = gamesReleaseGate.jobs['e2e-rallar-table'];
        const tableRun = toRunText({ table });
        const shards = table.strategy?.matrix.shard ?? [];

        expect(shards.map((shard) => toEvaluatedWorkflowText(tableRun, { 'matrix.shard': String(shard) }).trim())).toEqual(
            ['1/3', '2/3', '3/3'].map((shard) => `npx playwright test --config apps/rallar-table/playwright.config.ts --workers=1 --shard=${shard}`)
        );
        expect(new Set(shards.map((shard) => toEvaluatedWorkflowText(table.name, { 'matrix.shard': String(shard) }))).size).toBe(shards.length);
    });

    it('observes two Grumpy Town files without letting them block the lane (D1211)', () => {
        const observed = rooms.steps?.filter((step) => step['continue-on-error']) ?? [];

        expect(observed.flatMap((step) => step.run?.match(/[\w-]+\.spec\.ts/g) ?? [])).toEqual([
            'online-host-loss.spec.ts',
            'online-realtime.spec.ts'
        ]);
    });

    it('keeps Rallar Table account and code snapshots out of game-room artifacts', () => {
        const steps = Object.values(gamesReleaseGate.jobs).flatMap((job) => job.steps ?? []);
        const uploads = steps.filter(isUpload);
        const paths = uploads.flatMap((step) => step.with?.path?.trim().split('\n') ?? []);
        const snapshot = 'tmp/rallar-table-playwright/friend/error-context.md';

        expect(paths).toContain('tmp/dropworks-playwright');
        expect(paths.filter((pattern) => path.matchesGlob(snapshot, path.join(pattern, '**')))).toEqual([]);
    });
});
