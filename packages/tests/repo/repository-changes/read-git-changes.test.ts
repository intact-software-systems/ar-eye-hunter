import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { readChangedPaths, readChangedPathsBetweenRevisions, readMergeBase } from '../../../../scripts/repository-changes/read-git-changes.mjs';

const fixtureRoots: string[] = [];

afterEach(() => {
    for (const root of fixtureRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('Git change reads', () => {
    it('reports tracked, renamed, and untracked worktree paths without plan semantics', () => {
        const fixture = createRepository();
        writeFixture(fixture.root, 'docs/guide.md', 'updated\n');
        runGit(fixture.root, ['mv', 'src/original.ts', 'src/renamed.ts']);
        writeFixture(fixture.root, 'scripts/new-tool.sh', '#!/bin/sh\nexit 0\n');
        chmodSync(path.join(fixture.root, 'scripts/new-tool.sh'), 0o755);
        symlinkSync('../docs/guide.md', path.join(fixture.root, 'src/guide-link'));

        expect(readChangedPaths(fixture.root, fixture.base)).toEqual([
            {
                status: 'M',
                oldMode: '100644',
                newMode: '100644',
                path: 'docs/guide.md'
            },
            {
                status: 'A',
                oldMode: '000000',
                newMode: '100755',
                path: 'scripts/new-tool.sh'
            },
            {
                status: 'A',
                oldMode: '000000',
                newMode: '120000',
                path: 'src/guide-link'
            },
            {
                status: 'R100',
                oldMode: '100644',
                newMode: '100644',
                oldPath: 'src/original.ts',
                path: 'src/renamed.ts'
            }
        ]);
    });

    it('reports only committed changes between two validated revisions', () => {
        const fixture = createRepository();
        writeFixture(fixture.root, 'docs/guide.md', 'committed\n');
        runGit(fixture.root, ['add', '.']);
        runGit(fixture.root, ['commit', '--quiet', '-m', 'change guide']);
        const head = runGit(fixture.root, ['rev-parse', 'HEAD']).trim();
        writeFixture(fixture.root, 'untracked.txt', 'not part of the comparison\n');

        expect(readChangedPathsBetweenRevisions(fixture.root, fixture.base, head)).toEqual([
            {
                status: 'M',
                oldMode: '100644',
                newMode: '100644',
                path: 'docs/guide.md'
            }
        ]);
    });

    it('reads more changed paths than fit in the default child-process buffer', () => {
        const fixture = createRepository();
        const directory = path.join(fixture.root, 'a'.repeat(200), 'b'.repeat(200));
        mkdirSync(directory, { recursive: true });
        for (let index = 0; index < 3_000; index += 1) {
            writeFileSync(path.join(directory, `${index}.txt`), '');
        }

        expect(readChangedPaths(fixture.root, fixture.base)).toHaveLength(3_000);
    });

    it('reads the merge base of two validated revisions', () => {
        const fixture = createRepository();
        runGit(fixture.root, ['checkout', '--quiet', '-b', 'topic']);
        writeFixture(fixture.root, 'docs/guide.md', 'topic\n');
        runGit(fixture.root, ['commit', '--quiet', '-am', 'topic change']);
        runGit(fixture.root, ['checkout', '--quiet', '-']);
        writeFixture(fixture.root, 'src/original.ts', 'export const original = false;\n');
        runGit(fixture.root, ['commit', '--quiet', '-am', 'base change']);

        expect(readMergeBase(fixture.root, 'HEAD', 'topic')).toBe(fixture.base);
        expect(() => readMergeBase(fixture.root, '0'.repeat(40), 'HEAD')).toThrow(/^Git base is not a valid commit/u);
        expect(() => readMergeBase(fixture.root, 'HEAD', '0'.repeat(40))).toThrow(/^Git head is not a valid commit/u);
    });

    it('names the head when the head of a comparison is not a valid commit', () => {
        const fixture = createRepository();

        expect(() => readChangedPathsBetweenRevisions(fixture.root, fixture.base, '0'.repeat(40))).toThrow(
            /^Git head is not a valid commit/u
        );
    });

    it.each(['', '-n', 'HEAD\nmain'])('rejects an unsafe revision %j', (revision) => {
        const fixture = createRepository();

        expect(() => readChangedPaths(fixture.root, revision)).toThrow(/Git base/u);
    });
});

function createRepository(): { readonly root: string; readonly base: string; } {
    const root = mkdtempSync(path.join(tmpdir(), 'repository-changes-'));
    fixtureRoots.push(root);
    runGit(root, ['init', '--quiet']);
    runGit(root, ['config', 'user.email', 'test@example.com']);
    runGit(root, ['config', 'user.name', 'Test User']);
    writeFixture(root, 'docs/guide.md', 'initial\n');
    writeFixture(root, 'src/original.ts', 'export const original = true;\n');
    runGit(root, ['add', '.']);
    runGit(root, ['commit', '--quiet', '-m', 'initial']);
    return { root, base: runGit(root, ['rev-parse', 'HEAD']).trim() };
}

function writeFixture(root: string, relativePath: string, contents: string): void {
    const filePath = path.join(root, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, contents);
}

function runGit(root: string, args: string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}
