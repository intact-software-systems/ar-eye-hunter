import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

interface WorkflowJob {
    readonly if?: string;
    readonly needs?: string | readonly string[];
    readonly environment?: string;
    readonly steps: readonly Readonly<{ name: string; run?: string; }>[];
}

interface WorkflowDocument {
    readonly on: Readonly<Record<string, object | null>>;
    readonly jobs: Readonly<Record<'plan' | 'rehearsal' | 'live' | 'verdict', WorkflowJob>>;
}

const workflow = load(
    readFileSync(path.resolve(__dirname, '../../../.github/workflows/fifty-players.yml'), 'utf8')
) as WorkflowDocument;

let workingDirectory: string;

beforeEach(() => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'fifty-players-workflow-'));
});

afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
});

/** Runs the planning step's own script as the runner does. */
function planMachines(inputs: Readonly<Record<string, string>>): Readonly<{ status: number | null; output: string; }> {
    const outputFile = path.join(workingDirectory, 'output');
    const script = workflow.jobs.plan.steps.find(({ name }) => name === 'Plan the machines')?.run ?? '';
    const { status } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        env: {
            ...process.env,
            PLAY_TARGET: 'local',
            PLAY_APPROVED: 'false',
            PLAY_MACHINES: '3',
            PLAY_SECONDS: '600',
            ...inputs,
            GITHUB_OUTPUT: outputFile
        }
    });
    return { status, output: status === 0 ? readFileSync(outputFile, 'utf8') : '' };
}

describe('fifty players workflow', () => {
    it('starts only when a person dispatches it', () => {
        expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    });

    it('refuses a live run without the approval of the maintainer before any machine starts', () => {
        expect(planMachines({ PLAY_TARGET: 'live' }).status).toBe(1);
        expect(planMachines({ PLAY_TARGET: 'live', PLAY_APPROVED: 'true' }).status).toBe(0);
        expect(workflow.jobs.live.needs).toBe('plan');
        expect(workflow.jobs.live.if).toContain('inputs.maintainer_approved_live_run');
    });

    it('gives a secret and the production environment to the live machines only', () => {
        const { live, ...others } = workflow.jobs;
        expect(live.environment).toBe('production');
        expect(JSON.stringify(live)).toContain('secrets.');
        expect(JSON.stringify(others)).not.toMatch(/secrets\.|"environment"/u);
    });

    it('plans every machine and one start in the future', () => {
        const { output } = planMachines({});
        expect(output).toContain('machines=[1,2,3]\n');
        const startAt = Date.parse(/^start_at=(.+)$/mu.exec(output)?.[1] ?? '');
        expect(startAt).toBeGreaterThan(Date.now() + 10 * 60_000);
    });

    it.each([['PLAY_MACHINES', '0'], ['PLAY_MACHINES', 'x'], ['PLAY_SECONDS', '1801'], ['PLAY_SECONDS', '']])(
        'refuses %s "%s"',
        (input, value) => {
            expect(planMachines({ [input]: value }).status).toBe(1);
        }
    );

    it('judges the run whatever became of the machines', () => {
        expect(workflow.jobs.verdict.needs).toEqual(['plan', 'rehearsal', 'live']);
        expect(workflow.jobs.verdict.if).toContain('always()');
        expect(workflow.jobs.verdict.steps.some(({ run }) => run === 'npm run perf:fifty-players -- --merge')).toBe(true);
    });
});
