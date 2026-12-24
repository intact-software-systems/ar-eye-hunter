import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const repoRoot = path.resolve(__dirname, '../../../..');

/** A Git repository holding this repository's own dprint configuration and one commit of the given files. */
export function createFormatFixture(files: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(path.join(tmpdir(), 'changed-format-'));
    copyFileSync(path.join(repoRoot, 'dprint.json'), path.join(root, 'dprint.json'));
    writeFixtureFiles(root, files);
    runGit(root, ['init', '--quiet', '--initial-branch=main']);
    runGit(root, ['config', 'user.name', 'Fixture']);
    runGit(root, ['config', 'user.email', 'fixture@example.invalid']);
    commitAll(root, 'base');
    return root;
}

export function writeFixtureFiles(root: string, files: Readonly<Record<string, string>>): void {
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
}

export function commitAll(root: string, message: string): void {
    runGit(root, ['add', '--all']);
    runGit(root, ['commit', '--quiet', '-m', message]);
}

export function runGit(root: string, args: readonly string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}
