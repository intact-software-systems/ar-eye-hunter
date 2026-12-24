import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { commitAll, createFormatFixture, repoRoot, runGit, writeFixtureFiles } from './changed-format-fixture.ts';

const unformatted = 'export const answer = "yes"\n';
const formatted = 'export const answer = \'yes\';\n';
const temporaryRoots: string[] = [];

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('npm run check:changed-format', () => {
    it('fails on a new unformatted file, naming the file and the command that fixes it', () => {
        const root = createTopic({ 'src/kept.ts': formatted });
        writeFixtureFiles(root, { 'src/new.ts': unformatted, 'src/[id] page.ts': unformatted });
        commitAll(root, 'topic');

        const failed = runCheck(root);

        expect(failed.status).toBe(1);
        const fix = failed.stderr.split('\n').find((line) => line.includes('npx dprint fmt'))?.trim();
        expect(fix).toBe('npx dprint fmt \'src/[id] page.ts\' src/new.ts');
        spawnSync('bash', ['-c', fix!.replace('npx dprint', `'${path.join(repoRoot, 'node_modules/.bin/dprint')}'`)], { cwd: root });
        expect(runCheck(root).status).toBe(0);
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
        expect(result.stderr).not.toContain('src/debt-moved.ts');
        expect(result.stdout).toContain('src/debt-moved.ts');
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

    it('fails when dprint cannot check a file, instead of reading it as clean', () => {
        const root = createTopic({ 'README.md': '# Fixture\n' });
        writeFixtureFiles(root, { 'scripts/run.sh': 'echo hi\n' });
        commitAll(root, 'topic');

        const result = runCheck(root, createPathWithoutShfmt());

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('scripts/run.sh');
        expect(result.stderr).toContain('Cannot start formatter process');
        expect(result.stderr).toContain('shfmt');
    });

    it('fails when the base cannot be resolved', () => {
        const root = createTopic({ 'README.md': '# Fixture\n' });

        const result = runCheck(root, process.env.PATH, 'no-such-ref');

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

function runCheck(root: string, searchPath = process.env.PATH, base = 'main') {
    return spawnSync(process.execPath, [path.join(repoRoot, 'scripts/check-changed-format.mjs'), '--base', base], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PATH: searchPath }
    });
}

function createPathWithoutShfmt(): string {
    const directory = mkdtempSync(path.join(tmpdir(), 'path-without-shfmt-'));
    temporaryRoots.push(directory);
    symlinkSync(spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim(), path.join(directory, 'git'));
    return directory;
}
