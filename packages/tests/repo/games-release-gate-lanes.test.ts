import { readFileSync } from 'node:fs';
import path from 'node:path';

import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

interface WorkflowStep {
    readonly run?: string;
    readonly uses?: string;
    readonly with?: Readonly<{ path?: string; }>;
    readonly 'continue-on-error'?: boolean;
}

interface WorkflowJob {
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: Readonly<{ matrix: Readonly<{ lane?: readonly string[]; }>; }>;
}

interface WorkflowDocument {
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const releaseGate = load(
    readFileSync(path.join(repoRoot, '.github/workflows/release-gate.yml'), 'utf8')
) as WorkflowDocument;
const gamesReleaseGate = load(
    readFileSync(path.join(repoRoot, '.github/workflows/games-release-gate.yml'), 'utf8')
) as WorkflowDocument;

function toRunText(jobs: Readonly<Record<string, WorkflowJob>>): string {
    return Object.values(jobs).flatMap((job) => (job.steps ?? []).map((step) => step.run ?? '')).join('\n');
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

    it('runs the supported game-room browser lanes', () => {
        expect(gamesReleaseGate.jobs['e2e-game-rooms']?.strategy?.matrix?.lane).toEqual([
            'dropworks',
            'rallar-table',
            'ar-eye',
            'relic',
            'relic-continuity',
            'move-together',
            'matchmaking',
            'ar-eye-tournaments',
            'relic-tournaments',
            'grumpy-town'
        ]);
    });

    it('observes two Grumpy Town files without letting them block the lane (D1211)', () => {
        const observed = gamesReleaseGate.jobs['e2e-game-rooms']?.steps?.filter((step) => step['continue-on-error']) ?? [];

        expect(observed.flatMap((step) => step.run?.match(/[\w-]+\.spec\.ts/g) ?? [])).toEqual([
            'online-host-loss.spec.ts',
            'online-realtime.spec.ts'
        ]);
    });

    it('keeps Rallar Table account and code snapshots out of game-room artifacts', () => {
        const steps = gamesReleaseGate.jobs['e2e-game-rooms']?.steps ?? [];
        const uploads = steps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'));
        const paths = uploads.flatMap((step) => step.with?.path?.trim().split('\n') ?? []);
        const snapshot = 'tmp/rallar-table-playwright/friend/error-context.md';

        expect(paths).toContain('tmp/dropworks-playwright');
        expect(paths.filter((pattern) => path.matchesGlob(snapshot, path.join(pattern, '**')))).toEqual([]);
    });
});
