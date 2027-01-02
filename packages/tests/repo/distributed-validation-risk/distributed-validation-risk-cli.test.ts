import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../../..');
const commandPath = path.join(repoRoot, 'scripts/hosted-rallar/distributed-validation-risk.mjs');

describe('distributed validation risk command', () => {
    it('writes stable machine-readable output for an unrelated push', () => {
        const fixture = createGitFixture();
        const outputPath = path.join(fixture.root, 'decision.env');

        execFileSync(process.execPath, [
            commandPath,
            'select',
            '--repo-root',
            fixture.root,
            '--event-name',
            'push',
            '--base',
            fixture.base,
            '--head',
            fixture.head,
            '--output',
            outputPath
        ]);

        expect(readFileSync(outputPath, 'utf8')).toBe(
            [
                'selected=false',
                'reason_code=no-distributed-risk',
                'reason=Distributed validation not selected: no distributed-risk paths.',
                'risk_families_json=[]',
                'risk_paths_json=[]',
                ''
            ].join('\n')
        );
    });

    it('manual dispatch selects without a usable comparison range', () => {
        const outputPath = path.join(
            mkdtempSync(path.join(tmpdir(), 'distributed-risk-manual-')),
            'out'
        );

        const output = execFileSync(
            process.execPath,
            [
                commandPath,
                'select',
                '--repo-root',
                repoRoot,
                '--event-name',
                'workflow_dispatch',
                '--base',
                '',
                '--head',
                '',
                '--output',
                outputPath
            ],
            { encoding: 'utf8' }
        );

        expect(output).toContain('SELECTED: workflow_dispatch operator override.');
        expect(readFileSync(outputPath, 'utf8')).toContain('reason_code=manual-override');
    });

    it('keeps runtime classifier failures visible instead of converting them to a skip', () => {
        const outputPath = path.join(mkdtempSync(path.join(tmpdir(), 'distributed-risk-fail-')), 'out');
        const result = spawnSync(
            process.execPath,
            [
                commandPath,
                'select',
                '--repo-root',
                repoRoot,
                '--event-name',
                'push',
                '--base',
                'not-a-commit',
                '--head',
                'also-not-a-commit',
                '--output',
                outputPath
            ],
            { encoding: 'utf8' }
        );

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('FAIL: distributed validation risk:');
    });

    it.each([
        {
            name: 'a push that needs neither',
            decided: { selected: 'false', compare: 'success', rollout: 'false' },
            results: ['skipped', 'skipped', 'skipped'],
            sentence: 'Nothing ran on the servers: no manifest was selected and the API was not rolled out. No code the API servers run changed.'
        },
        {
            name: 'a push while the automatic update is off',
            decided: { selected: 'false', compare: 'skipped', rollout: '' },
            results: ['skipped', 'skipped', 'skipped'],
            sentence: 'Nothing ran on the servers: no manifest was selected, and the automatic update of the API is switched off.'
        },
        {
            name: 'a rollout alone',
            decided: { selected: 'false', compare: 'success', rollout: 'true' },
            results: ['success', 'success', 'skipped'],
            sentence: 'The API was rolled out at this commit and states it. No manifest ran against it.'
        },
        {
            name: 'a run with the manifests',
            decided: { selected: 'true', compare: 'skipped', rollout: '' },
            results: ['success', 'success', 'success'],
            sentence: 'The API was rolled out at this commit and the supported manifests passed against it.'
        }
    ])('says in one sentence what $name did', ({ decided, results, sentence }) => {
        expect(conclude({ ...decided, results })).toMatchObject({ status: 0, stdout: `${sentence}\n` });
    });

    it.each([
        { selected: 'false', compare: 'success', rollout: 'false', selection: 'failure', results: ['skipped', 'skipped', 'skipped'] },
        { selected: '', compare: 'success', rollout: 'false', results: ['skipped', 'skipped', 'skipped'] },
        { selected: 'invalid', compare: 'success', rollout: 'false', results: ['skipped', 'skipped', 'skipped'] },
        // The comparison ran, but its answer did not arrive: a wrong step or output name.
        { selected: 'false', compare: 'success', rollout: '', results: ['skipped', 'skipped', 'skipped'] },
        { selected: 'false', compare: '', rollout: '', results: ['skipped', 'skipped', 'skipped'] },
        { selected: 'false', compare: 'skipped', rollout: 'false', results: ['skipped', 'skipped', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'false', results: ['success', 'skipped', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'false', results: ['skipped', 'success', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'false', results: ['skipped', 'skipped', 'success'] },
        { selected: 'true', compare: 'skipped', rollout: '', results: ['failure', 'success', 'success'] },
        { selected: 'true', compare: 'skipped', rollout: '', results: ['success', 'failure', 'success'] },
        { selected: 'true', compare: 'skipped', rollout: '', results: ['success', 'success', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'true', results: ['success', 'failure', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'true', results: ['success', 'cancelled', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'true', results: ['failure', 'success', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'true', results: ['success', 'skipped', 'skipped'] },
        { selected: 'false', compare: 'success', rollout: 'true', results: ['success', 'success', 'success'] }
    ])('fails a run whose jobs did not do what was decided: %o', (scenario) => {
        expect(conclude(scenario)).toMatchObject({ status: 1, stdout: '' });
    });
});

function conclude(input: {
    readonly selected: string;
    readonly compare: string;
    readonly rollout: string;
    readonly selection?: string;
    readonly results: readonly string[];
}): { readonly status: number | null; readonly stdout: string; } {
    const [preflight, prepare, run] = input.results;
    const options = {
        selected: input.selected,
        'compare-outcome': input.compare,
        'rollout-only': input.rollout,
        'rollout-reason': input.compare === 'success' ? 'No code the API servers run changed.' : '',
        'selection-result': input.selection ?? 'success',
        'preflight-result': preflight,
        'prepare-result': prepare,
        held: prepare === 'success' ? 'false' : '',
        'run-result': run
    };
    return spawnSync(
        process.execPath,
        [commandPath, 'conclude', ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value])],
        { encoding: 'utf8' }
    );
}

function createGitFixture(): {
    readonly root: string;
    readonly base: string;
    readonly head: string;
} {
    const root = mkdtempSync(path.join(tmpdir(), 'distributed-risk-git-'));
    execFileSync('git', ['init'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: root });
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    writeFileSync(path.join(root, 'docs/operator-guide.md'), 'version one\n');
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'base'], { cwd: root });
    const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    writeFileSync(path.join(root, 'docs/operator-guide.md'), 'version two\n');
    execFileSync('git', ['add', '.'], { cwd: root });
    execFileSync('git', ['commit', '-m', 'head'], { cwd: root });
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    return { root, base, head };
}
