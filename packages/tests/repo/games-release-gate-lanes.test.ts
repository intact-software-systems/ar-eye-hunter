import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
    describe,
    expect,
    it
} from 'vitest';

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
    readonly needs?: string | readonly string[];
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: {
        readonly 'fail-fast': boolean;
        readonly matrix: { readonly lane?: readonly string[]; readonly shard?: readonly number[]; };
    };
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
                '(cd apps/ar-eye-hunter-server-v1 && bunx tsc -p tsconfig.json --noEmit)',
                '(cd apps/relic-hunter-server-v1 && bunx tsc -p tsconfig.json --noEmit)'
            ]
        ) {
            expect(gamesRun).toContain(command);
            expect(platformRun).not.toContain(command);
        }
    });

    it('partitions the solo suite exactly once and keeps multiplayer independent of solo failures', () => {
        const solo = gamesReleaseGate.jobs['fjordfall-solo'];
        const rooms = gamesReleaseGate.jobs['e2e-game-rooms'];
        expect(solo.needs ?? []).not.toContain('e2e-game-rooms');
        expect(rooms.needs ?? []).not.toContain('fjordfall-solo');
        const shards = solo?.strategy?.matrix.shard ?? [];
        expect(shards.length).toBeGreaterThan(1);
        expect(shards.toSorted((a, b) => a - b)).toEqual(Array.from({ length: shards.length }, (_, i) => i + 1));
        expect(solo.strategy?.['fail-fast']).toBe(false);
        const soloRun = toRunText({ solo });
        expect(soloRun).toContain('--shard=${{ matrix.shard }}/${{ strategy.job-total }}');
        expect(soloRun).not.toContain('apps/fjordfall/multiplayer.config.ts');

        const roomsRun = toRunText({ rooms });
        expect(roomsRun).not.toContain('apps/fjordfall/playwright.config.ts');
    });

    it('provides Mesa a virtual display only for the two Fjordfall browser commands', () => {
        const mesa = Object.entries(gamesReleaseGate.jobs).flatMap(([job, definition]) =>
            (definition.steps ?? [])
                .filter((step) => step.env?.FJORDFALL_CHROMIUM_RENDERER === 'mesa')
                .map((step) => [job, step.shell, step.run])
        );
        const display = 'xvfb-run -a bash --noprofile --norc -eo pipefail {0}';
        const command = /^npx playwright test --config apps\/fjordfall\/playwright\.config\.ts\s/;
        expect(mesa.toSorted()).toEqual([
            ['e2e-game-rooms', display, 'npx playwright test --config apps/fjordfall/multiplayer.config.ts'],
            ['fjordfall-solo', display, expect.stringMatching(command)]
        ]);
    });

    it('keeps private Fjordfall room output out of release artifacts even after a failure', () => {
        for (const job of Object.values(gamesReleaseGate.jobs)) {
            for (const step of job.steps ?? []) {
                if (!step.uses?.startsWith('actions/upload-artifact@')) {
                    continue;
                }
                expect(step.with?.path).not.toContain('tmp/fjordfall-multiplayer');
                if (job === gamesReleaseGate.jobs['e2e-game-rooms'] && step.if?.includes('failure()')) {
                    expect(step.if).toContain('matrix.lane != \'fjordfall\'');
                }
            }
        }
    });

    it('routes game Bun tests through the split script', () => {
        expect(gamesRun).toContain('npm run test:bun:games');
    });

    it('runs the supported game-room browser lanes', () => {
        expect(gamesReleaseGate.jobs['e2e-game-rooms']?.strategy?.matrix?.lane).toEqual([
            'fjordfall',
            'dropworks',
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
});
