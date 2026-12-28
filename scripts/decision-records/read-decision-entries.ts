import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

export const decisionRecordRoot = 'docs/decisions';

export interface DecisionEntry {
    readonly id: string;
    readonly path: string;
}

export interface DecisionIndexLine extends DecisionEntry {
    readonly line: string;
}

interface MatchingLine {
    readonly path: string;
    readonly line: string;
}

/** Every entry heading a commit or tree holds, in path and line order; an id with two headings is there twice. */
export function readDecisionEntries(repoRoot: string, revision: string): readonly DecisionEntry[] {
    return readMatchingLines(repoRoot, revision, '^### [A-Z]+[0-9]+$')
        .map(({ path: entryPath, line }) => ({ id: line.slice('### '.length), path: entryPath }));
}

/** The entries that have nothing below their heading. */
export function readEntriesWithoutText(repoRoot: string, revision: string): readonly DecisionEntry[] {
    const lines = readMatchingLines(repoRoot, revision, '[^[:space:]]');
    return lines.flatMap(({ path: entryPath, line }, index) => {
        const next = lines.at(index + 1);
        const hasText = next?.path === entryPath && !/^#{1,3} /u.test(next.line);
        return /^### [A-Z]+\d+$/u.test(line) && !hasText ? [{ id: line.slice('### '.length), path: entryPath }] : [];
    });
}

/** Headings that start with an id and go on, so that `grep '^### D515$'` does not find them. */
export function readInexactHeadings(repoRoot: string, revision: string): readonly DecisionEntry[] {
    return readMatchingLines(repoRoot, revision, '^##+ *[A-Z]+[0-9]+([^A-Za-z0-9].*)?$')
        .filter(({ line }) => !/^### [A-Z]+\d+$/u.test(line))
        .map(({ path: entryPath, line }) => ({ id: /[A-Z]+\d+/u.exec(line)![0], path: entryPath }));
}

/** The lines of the areas' indexes (`alm.md`, `tooling.md`) that list one entry each. */
export function readDecisionIndexLines(repoRoot: string, revision: string): readonly DecisionIndexLine[] {
    return readMatchingLines(repoRoot, revision, '^(- |\\| )\\[[A-Z]+[0-9]+\\]\\(')
        .filter((match) => path.posix.dirname(match.path) === decisionRecordRoot)
        .map(({ path: indexPath, line }) => ({
            id: line.slice(line.indexOf('[') + 1, line.indexOf(']')),
            path: indexPath,
            line
        }));
}

/** The files of the record that have a title, a level-1 heading above their first entry. */
export function readTitledPaths(repoRoot: string, revision: string): ReadonlySet<string> {
    const firstHeadings = Map.groupBy(
        readMatchingLines(repoRoot, revision, '^(# |### [A-Z]+[0-9]+$)'),
        (match) => match.path
    );
    return new Set([...firstHeadings].filter(([, [first]]) => first.line.startsWith('# ')).map(([file]) => file));
}

/** The files named like an entry's own file, `alm/d1432.md`, whether or not they hold the entry. */
export function readOwnFilePaths(repoRoot: string, revision: string): readonly DecisionEntry[] {
    return execFileSync('git', [
        'ls-tree',
        '-r',
        '-z',
        '--name-only',
        '--full-tree',
        revision,
        '--',
        `${decisionRecordRoot}/`
    ], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: commandOutputMaxBuffer
    }).split('\0').flatMap((file) => {
        const id = /^docs\/decisions\/[^/]+\/([a-z]+\d+)\.md$/u.exec(file)?.[1];
        return id === undefined ? [] : [{ id: id.toUpperCase(), path: file }];
    });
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
        [
            'grep',
            '--full-name',
            '--no-color',
            '--no-line-number',
            '--no-column',
            '-z',
            '-E',
            '-e',
            pattern,
            revision,
            '--',
            decisionRecordRoot
        ],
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
