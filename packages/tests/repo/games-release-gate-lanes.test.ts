import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
    describe,
    expect,
    it
} from 'vitest';

import { toEvaluatedWorkflowText } from './to-evaluated-workflow-text.ts';

interface WorkflowStep {
    readonly if?: string;
    readonly run?: string;
    readonly uses?: string;
    readonly with?: Readonly<{ path?: string; }>;
    readonly 'continue-on-error'?: boolean;
}

interface BrowserMatrix {
    readonly lane: readonly string[];
    readonly include?: readonly { readonly lane: string; readonly shard: string; }[];
}

interface WorkflowJob {
    readonly name: string;
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: Readonly<{ matrix: BrowserMatrix; }>;
}

interface WorkflowDocument {
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

const releaseGate = readWorkflow('release-gate.yml');
const gamesReleaseGate = readWorkflow('games-release-gate.yml');
const rooms = gamesReleaseGate.jobs['e2e-game-rooms'];

function toRunText(jobs: Readonly<Record<string, WorkflowJob>>): string {
    return Object.values(jobs).flatMap((job) => (job.steps ?? []).map((step) => step.run ?? '')).join('\n');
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

    it('runs only the three game lanes', () => {
        expect(Object.keys(gamesReleaseGate.jobs).toSorted()).toEqual([
            'bun-games',
            'checks-games',
            'e2e-game-rooms'
        ]);
    });

    it('routes game Bun tests through the split script', () => {
        expect(gamesRun).toContain('npm run test:bun:games');
    });

    it('runs the supported game-room browser lanes once each outside the Table shards', () => {
        expect(rooms.strategy?.matrix.lane.toSorted()).toEqual([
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
        const uploads = steps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'));
        const paths = uploads.flatMap((step) => step.with?.path?.trim().split('\n') ?? []);
        const snapshot = 'tmp/rallar-table-playwright/friend/error-context.md';

        expect(paths).toContain('tmp/dropworks-playwright');
        expect(paths.filter((pattern) => path.matchesGlob(snapshot, path.join(pattern, '**')))).toEqual([]);
    });
});
