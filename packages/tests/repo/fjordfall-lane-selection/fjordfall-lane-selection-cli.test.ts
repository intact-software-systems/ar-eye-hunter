import { execFileSync, spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
    afterEach,
    beforeEach,
    expect,
    it
} from 'vitest';

const commandPath = path.resolve(__dirname, '../../../../scripts/fjordfall-lane-selection.mjs');
let directory: string;

beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'fjordfall-lane-selection-'));
    runGit(['init', '--quiet', '--initial-branch', 'main', 'repository']);
    commitFile('docs/guide.md');
});

afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
});

it.each([
    { changedPath: 'docs/topic.md', output: 'run_fjordfall=false\n' },
    { changedPath: 'apps/fjordfall/src/a.ts', output: 'run_fjordfall=true\n' }
])('writes $output for $changedPath, ignoring what only main changed', ({ changedPath, output }) => {
    runGit(['-C', 'repository', 'checkout', '--quiet', '-b', 'topic']);
    commitFile(changedPath);
    runGit(['-C', 'repository', 'checkout', '--quiet', 'main']);
    commitFile('packages/shared/base-only.ts');

    expect(runSelection('topic')).toEqual({ status: 0, githubOutput: output });
});

it('fails without an output for a missing revision, so the gate runs the tests', () => {
    expect(runSelection('0'.repeat(40))).toEqual({ status: 1, githubOutput: undefined });
});

function runSelection(head: string): { readonly status: number | null; readonly githubOutput: string | undefined; } {
    const githubOutputPath = path.join(directory, 'github-output');
    const { status } = spawnSync(process.execPath, [commandPath, '--base', 'main', '--head', head], {
        cwd: path.join(directory, 'repository'),
        env: { ...process.env, GITHUB_OUTPUT: githubOutputPath }
    });
    return {
        status,
        githubOutput: existsSync(githubOutputPath) ? readFileSync(githubOutputPath, 'utf8') : undefined
    };
}

function commitFile(relativePath: string): void {
    const filePath = path.join(directory, 'repository', relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, 'contents\n');
    runGit(['-C', 'repository', 'add', '.']);
    runGit([
        '-C',
        'repository',
        '-c',
        'user.name=Test User',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--quiet',
        '-m',
        'commit file'
    ]);
}

function runGit(args: readonly string[]): void {
    execFileSync('git', args, { cwd: directory });
}
