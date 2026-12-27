import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

export const decisionRecordRoot = 'docs/decisions';

export interface DecisionEntry {
    readonly id: string;
    readonly path: string;
}

/** Every entry heading a commit or tree holds, in path and line order; an id with two headings is there twice. */
export function readDecisionEntries(repoRoot: string, revision: string): readonly DecisionEntry[] {
    return readMatchingLines(repoRoot, revision, '^### [A-Z]+[0-9]+$')
        .map(({ path: entryPath, line }) => ({ id: line.slice('### '.length), path: entryPath }));
}

export interface DecisionIndexLine extends DecisionEntry {
    readonly line: string;
}

/** The lines of the areas' indexes (`alm.md`, `tooling.md`) that list one entry each. */
export function readDecisionIndexLines(repoRoot: string, revision: string): readonly DecisionIndexLine[] {
    return readMatchingLines(repoRoot, revision, '^(- |\\| )\\[[A-Z]+[0-9]+\\]\\(')
        .map(({ path: indexPath, line }) => ({
            id: line.slice(line.indexOf('[') + 1, line.indexOf(']')),
            path: indexPath,
            line
        }));
}

/** The files of the record whose text has a title, a level-1 heading. */
export function readTitledPaths(repoRoot: string, revision: string): ReadonlySet<string> {
    return new Set(readMatchingLines(repoRoot, revision, '^# ').map((match) => match.path));
}

/** `docs/decisions/alm/d962-onwards.md` and `docs/decisions/alm.md` both belong to the area `alm`. */
export function toDecisionArea(entryPath: string): string {
    return path.posix.relative(decisionRecordRoot, entryPath).split('/')[0].replace(/\.md$/u, '');
}

export function toOwnFilePath(area: string, id: string): string {
    return `${decisionRecordRoot}/${area}/${id.toLowerCase()}.md`;
}

function readMatchingLines(repoRoot: string, revision: string, pattern: string): readonly MatchingLine[] {
    const result = spawnSync(
        'git',
        ['grep', '--full-name', '-z', '-E', '-e', pattern, revision, '--', decisionRecordRoot],
        { cwd: repoRoot, encoding: 'utf8', maxBuffer: commandOutputMaxBuffer }
    );
    // `git grep` ends with 1 when no line matches.
    if (result.status !== 0 && !(result.status === 1 && result.stderr === '')) {
        throw new Error(
            `Git could not read the decision record of ${revision}: ${result.error?.message ?? result.stderr}`
        );
    }
    return result.stdout.split('\n').filter(Boolean).map((match) => {
        const [revisionPath, line] = match.split('\0');
        return { path: revisionPath.slice(revision.length + 1), line };
    });
}

interface MatchingLine {
    readonly path: string;
    readonly line: string;
}
