import { execFileSync } from 'node:child_process';

import { Either } from '../../packages/shared/resilience/Either.ts';
import type { StoredRowSource } from './compute-stored-row-shapes.ts';

/** A file's text at a revision, null when the revision has no such file; or the `read-failed` finding. */
export type GitFileRead = Either<string, string | null>;

/** The files present at the revision; a path the revision lacks is left out, and the first read failure returned. */
export function readGitSources(
    repoRoot: string,
    revision: string,
    paths: readonly (string | null)[]
): Either<string, readonly StoredRowSource[]> {
    const sources: StoredRowSource[] = [];
    for (const path of paths) {
        const text = path === null
            ? Either.ofRight<string, string | null>(null)
            : readGitFile(repoRoot, revision, path);
        if (text.left !== undefined) {
            return Either.ofLeft(text.left);
        }
        if (path !== null && text.right !== null && text.right !== undefined) {
            sources.push({ path, text: text.right });
        }
    }
    return Either.ofRight(sources);
}

/** Absent only when the revision's tree has no entry at the path; any other Git failure is `read-failed`. */
export function readGitFile(repoRoot: string, revision: string, path: string): GitFileRead {
    try {
        const listed = readGitOutput(repoRoot, ['ls-tree', '--name-only', '-z', revision, '--', path], []);
        if (!listed.split('\0').includes(path)) {
            return Either.ofRight(null);
        }
        return Either.ofRight(readGitOutput(repoRoot, ['show', `${revision}:${path}`], []));
    }
    catch (error) {
        const stderr = typeof error === 'object' && error !== null ? Reflect.get(error, 'stderr') : undefined;
        const cause = typeof stderr === 'string' && stderr.trim() !== '' ? stderr.trim().split('\n')[0] : String(error);
        return Either.ofLeft(`stored-row-shape.read-failed: ${revision}:${path}: ${cause}`);
    }
}

/** Git's output; an exit status in `quiet` (such as `git grep` finding nothing) answers empty output. */
export function readGitOutput(repoRoot: string, args: readonly string[], quiet: readonly number[]): string {
    try {
        return execFileSync('git', args, {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 64 * 1024 * 1024
        });
    }
    catch (error) {
        const status = typeof error === 'object' && error !== null ? Reflect.get(error, 'status') : undefined;
        if (typeof status === 'number' && quiet.includes(status)) {
            return '';
        }
        throw error;
    }
}
