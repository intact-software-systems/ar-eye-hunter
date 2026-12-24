import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { governanceGatePhases } from '../../../../scripts/governance-gate/governance-gate-phases.mjs';
import { commitAll, createFormatFixture, repoRoot, runGit, writeFixtureFiles } from './changed-format-fixture.ts';

const unformatted = 'export const answer = "yes"\n';
const formatted = 'export const answer = \'yes\';\n';
const unparsable = 'export const = ;\n';
const temporaryRoots: string[] = [];

interface RunCheckOptions {
    readonly base?: string;
    readonly args?: readonly string[];
    readonly env?: Readonly<Record<string, string>>;
}

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('npm run check:changed-format', () => {
    it('ends a failure with the count and the command that fixes it, and lists the files above them', () => {
        const root = createTopic({ 'src/kept.ts': formatted });
        writeFixtureFiles(root, { 'src/new.ts': unformatted, 'src/[id] page.ts': unformatted });
        commitAll(root, 'topic');

        const failed = runCheck(root);

        expect(failed.status).toBe(1);
        expect(failed.stderr.trimEnd().split('\n')).toEqual([
            'Not formatted:',
            '  src/[id] page.ts',
            '  src/new.ts',
            'FAIL: changed-file formatting: 2 new or previously formatted files are not formatted. Fix them with:',
            '  npm run check:changed-format -- --base main --fix'
        ]);
    });

    it('formats exactly the files that fail with --fix', () => {
        const root = createTopic({ 'src/clean.ts': formatted, 'src/debt.ts': unformatted, 'src/untouched.ts': unformatted });
        const grownDebt = `${unformatted}export const more = "also"\n`;
        writeFixtureFiles(root, { 'src/[id] page.ts': unformatted, 'src/clean.ts': unformatted, 'src/debt.ts': grownDebt });
        commitAll(root, 'topic');

        const fixed = runCheck(root, { args: ['--fix'] });

        expect({ status: fixed.status, stderr: fixed.stderr }).toEqual({ status: 0, stderr: '' });
        expect(readFixtureFiles(root, ['src/[id] page.ts', 'src/clean.ts'])).toEqual([formatted, formatted]);
        expect(readFixtureFiles(root, ['src/debt.ts', 'src/untouched.ts'])).toEqual([grownDebt, unformatted]);
        expect(runCheck(root).status).toBe(0);
    });

    it('keeps the count and a working fix command through the Governance Gate when 139 long names fail', () => {
        const longName = (group: string, index: number) => `src/${group}/${'long-directory-name/'.repeat(5)}file-${index}.ts`;
        const debt = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [longName('debt', index), unformatted]));
        const drift = Object.fromEntries(Array.from({ length: 139 }, (_, index) => [longName('drift', index), unformatted]));
        const root = createTopic({ ...debt, 'package.json': createGatePackageJson() });
        runGit(root, ['update-ref', 'refs/remotes/origin/main', 'main']);
        writeFixtureFiles(root, { ...drift, ...Object.fromEntries(Object.keys(debt).map((file) => [file, `${unformatted}\n`])) });
        commitAll(root, 'topic');
        const runGate = () => spawnSync(process.execPath, [path.join(repoRoot, 'scripts/governance-gate.mjs')], { cwd: root, encoding: 'utf8' });

        const failed = runGate();

        expect(failed.status).toBe(1);
        const lines = failed.stderr.trimEnd().split('\n');
        expect(lines.at(-2)).toContain('139 new or previously formatted files are not formatted');
        expect(lines.at(-1)?.trim()).toBe('npm run check:changed-format -- --fix');
        expect(spawnSync('bash', ['-c', lines.at(-1)!], { cwd: root }).status).toBe(0);
        expect(runGate().status).toBe(0);
    });

    it('fails on a file that was formatted at the merge base and no longer is', () => {
        const root = createTopic({ 'src/changed.ts': formatted });
        writeFixtureFiles(root, { 'src/changed.ts': unformatted });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('src/changed.ts');
    });

    it('lists a file that was already unformatted at the merge base, without failing', () => {
        const root = createTopic({ 'src/old-debt.ts': unformatted });
        writeFixtureFiles(root, { 'src/old-debt.ts': `${unformatted}export const more = "also"\n` });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('src/old-debt.ts');
    });

    it('compares a renamed file with its old path at the merge base', () => {
        const body = Array.from({ length: 20 }, (_, index) => `export const value${index} = ${index};\n`).join('');
        const root = createTopic({ 'src/clean.ts': body, 'src/debt.ts': `${body}${unformatted}` });
        runGit(root, ['mv', 'src/clean.ts', 'src/clean-moved.ts']);
        runGit(root, ['mv', 'src/debt.ts', 'src/debt-moved.ts']);
        writeFixtureFiles(root, { 'src/clean-moved.ts': `${body}${unformatted}` });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('src/clean-moved.ts');
        expect(result.stderr).toContain('FAIL: changed-file formatting: 1 new');
        expect(result.stderr).toMatch(/Already unformatted before this branch[^:]*:\n {2}src\/debt-moved\.ts\n/u);
    });

    it('fails on an unformatted file renamed out of a path dprint.json excludes', () => {
        const root = createTopic({ 'tmp/a.ts': unformatted });
        mkdirSync(path.join(root, 'src'));
        runGit(root, ['mv', 'tmp/a.ts', 'src/a.ts']);
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('  src/a.ts\nFAIL:');
    });

    it('judges the merge base by its own dprint.json, so a touched file a new setting unformats fails', () => {
        const root = createTopic({ 'src/touched.ts': formatted });
        const config = readFileSync(path.join(root, 'dprint.json'), 'utf8');
        writeFixtureFiles(root, {
            'dprint.json': config.replace('"alwaysSingle"', '"alwaysDouble"'),
            'src/touched.ts': `${formatted}export const more = true;\n`
        });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('  src/touched.ts\nFAIL:');
    });

    it('judges the merge base version at its real path, where an override may apply', () => {
        const wide = `export const wide = '${'x'.repeat(60)}' + '${'y'.repeat(60)}';\n`;
        const root = createTopic({ 'packages/tests/wide.ts': wide });
        writeFixtureFiles(root, { 'packages/tests/wide.ts': `${wide}${unformatted}` });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('  packages/tests/wide.ts\nFAIL:');
    });

    it('recognises the merge base version when the temporary directory is a symlink', () => {
        const root = createTopic({ 'src/debt.ts': unformatted });
        writeFixtureFiles(root, { 'src/debt.ts': `${unformatted}export const topic = true;\n` });
        commitAll(root, 'topic');
        const directory = createTemporaryDirectory();
        mkdirSync(path.join(directory, 'real'));
        symlinkSync('real', path.join(directory, 'link'));

        const result = runCheck(root, { env: { TMPDIR: path.join(directory, 'link') } });

        expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
        expect(readdirSync(path.join(directory, 'real'))).toEqual([]);
    });

    it.each(['!bang.ts', '#hash.ts', '{a,b}.ts', ' space.ts'])('checks a root-level file named %j', (file) => {
        const root = createTopic({ 'README.md': '# Fixture\n' });
        writeFixtureFiles(root, { [file]: unformatted });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(`  ${file}\nFAIL:`);
    });

    it('checks a tracked file in a directory .gitignore names', () => {
        const root = createTopic({ '.gitignore': 'ignored/\n' });
        writeFixtureFiles(root, { 'ignored/tracked.ts': unformatted });
        runGit(root, ['add', '--force', 'ignored/tracked.ts']);
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('  ignored/tracked.ts\nFAIL:');
    });

    it.each(['back\\slash.ts', 'new\nline.ts', 'return\r.ts', 'star*.ts', 'mark?.ts'])('refuses the name %j, which dprint cannot be given', (file) => {
        const root = createTopic({ 'README.md': '# Fixture\n' });
        writeFixtureFiles(root, { [`src/${file}`]: formatted });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(JSON.stringify(`src/${file}`));
        expect(result.stderr).toContain('Rename');
    });

    it('refuses a name that is not UTF-8', () => {
        const root = createTopic({ 'README.md': '# Fixture\n' });
        writeFileSync(Buffer.concat([Buffer.from(`${root}/latin-`), Buffer.from([0xe9]), Buffer.from('.ts')]), unformatted);
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('Rename');
    });

    it('does not check a changed symlink to an unformatted file', () => {
        const root = createTopic({ 'src/untouched.ts': unformatted });
        symlinkSync('untouched.ts', path.join(root, 'src/link.ts'));
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    });

    it('passes deleted files and generated files that dprint.json excludes', () => {
        const root = createTopic({ 'src/removed.ts': formatted });
        runGit(root, ['rm', '--quiet', 'src/removed.ts']);
        writeFixtureFiles(root, { 'governance/generated.ts': unformatted, 'src/clean.ts': formatted });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    });

    it('judges against the merge base, so main moving on cannot fail a branch', () => {
        const root = createTopic({ 'src/debt.ts': unformatted });
        writeFixtureFiles(root, { 'src/debt.ts': `${unformatted}export const topic = true;\n` });
        commitAll(root, 'topic');
        runGit(root, ['checkout', '--quiet', 'main']);
        writeFixtureFiles(root, { 'src/debt.ts': formatted, 'src/only-on-main.ts': unformatted });
        commitAll(root, 'main formats the file and adds another');
        runGit(root, ['checkout', '--quiet', 'topic']);

        const result = runCheck(root);

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('src/debt.ts');
    });

    it('names shfmt when it is missing, instead of reading a shell script as clean', () => {
        const root = createTopic({ 'README.md': '# Fixture\n' });
        writeFixtureFiles(root, { 'scripts/run.sh': 'echo hi\n' });
        commitAll(root, 'topic');

        const result = runCheck(root, { env: { PATH: createPathWithoutShfmt() } });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('scripts/run.sh');
        expect(result.stderr).toContain('Cannot start formatter process');
        expect(result.stderr).toContain('Install shfmt');
    });

    it('says that the file of the branch is the one dprint cannot parse', () => {
        const root = createTopic({ 'src/broken.ts': formatted });
        writeFixtureFiles(root, { 'src/broken.ts': unparsable });
        commitAll(root, 'topic');

        const result = runCheck(root);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('dprint could not check the files of this branch');
        expect(result.stderr).toContain('Error formatting src/broken.ts');
        expect(result.stderr).not.toContain('shfmt');
    });

    it('says that the merge base version is the one dprint cannot parse, and passes once the file is formatted', () => {
        const root = createTopic({ 'src/repaired.ts': unparsable });
        writeFixtureFiles(root, { 'src/repaired.ts': unformatted });
        commitAll(root, 'topic');

        const failed = runCheck(root);

        expect(failed.status).toBe(1);
        expect(failed.stderr).toContain('dprint could not check the merge base\'s version of these files');
        expect(failed.stderr).toContain('Error formatting src/repaired.ts');
        expect(failed.stderr).toContain('npx dprint fmt');
        expect(failed.stderr).not.toContain('shfmt');
        writeFixtureFiles(root, { 'src/repaired.ts': formatted });
        expect(runCheck(root).status).toBe(0);
    });

    it('checks the whole repository when run from a subdirectory', () => {
        const root = createTopic({ 'README.md': '# Fixture\n' });
        writeFixtureFiles(root, { 'src/new.ts': unformatted });
        commitAll(root, 'topic');

        const result = runCheck(path.join(root, 'src'));

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('src/new.ts');
    });

    it('fails when the base cannot be resolved', () => {
        const root = createTopic({ 'README.md': '# Fixture\n' });

        const result = runCheck(root, { base: 'no-such-ref' });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('no-such-ref');
    });
}, 60_000);

/** A `topic` branch checked out from a `main` that holds the given files. */
function createTopic(files: Readonly<Record<string, string>>): string {
    const root = createFormatFixture(files);
    temporaryRoots.push(root);
    runGit(root, ['checkout', '--quiet', '-b', 'topic']);
    return root;
}

function runCheck(root: string, { base = 'main', args = [], env = {} }: RunCheckOptions = {}) {
    return spawnSync(process.execPath, [path.join(repoRoot, 'scripts/check-changed-format.mjs'), '--base', base, ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ...env }
    });
}

function readFixtureFiles(root: string, files: readonly string[]): string[] {
    return files.map((file) => readFileSync(path.join(root, file), 'utf8'));
}

/** Every Governance Gate phase as a command that passes, except the real changed-file formatting check. */
function createGatePackageJson(): string {
    const scripts = Object.fromEntries(governanceGatePhases.map(({ command }) => [command, 'node --version']));
    scripts['check:changed-format'] = `node ${path.join(repoRoot, 'scripts/check-changed-format.mjs')}`;
    return `${JSON.stringify({ name: 'changed-format-fixture', private: true, scripts }, undefined, 2)}\n`;
}

function createPathWithoutShfmt(): string {
    const directory = createTemporaryDirectory();
    symlinkSync(spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim(), path.join(directory, 'git'));
    return directory;
}

function createTemporaryDirectory(): string {
    const directory = mkdtempSync(path.join(tmpdir(), 'changed-format-directory-'));
    temporaryRoots.push(directory);
    return directory;
}
