import { spawnSync } from 'node:child_process';

import { readMergeBase } from '../repository-changes/read-git-changes.mjs';
import {
    readDecisionEntries,
    readDecisionIndexLines,
    readInexactHeadings,
    readTitledPaths,
    toDecisionArea,
    toOwnFilePath,
    type DecisionEntry,
    type DecisionIndexLine
} from './read-decision-entries.ts';

export interface NewDecisionEntry extends DecisionEntry {
    readonly ownFilePath: string;
    readonly hasTitle: boolean;
}

export interface ChangedIndexLine extends DecisionIndexLine {
    /** The line at the merge base; absent when the branch adds the line. */
    readonly baseLine?: string;
}

export interface DecisionRecordChange {
    /** Entries this branch adds to an existing area, each with the file of its own that the README asks for. */
    readonly newEntries: readonly NewDecisionEntry[];
    /** Headings of new entries that hold more than the id. */
    readonly inexactHeadings: readonly DecisionEntry[];
    /** Lines of an existing area's index that this branch adds or changes. */
    readonly changedIndexLines: readonly ChangedIndexLine[];
    /** Entry headings of the tree that merging this branch into the base gives. */
    readonly joinedEntries: readonly DecisionEntry[];
    readonly conflictsWithBase: boolean;
}

interface JoinedTree {
    readonly tree: string;
    readonly conflicts: boolean;
}

export function readDecisionRecordChange(repoRoot: string, base: string): DecisionRecordChange {
    const mergeBase = readMergeBase(repoRoot, base, 'HEAD');
    const baseEntries = readDecisionEntries(repoRoot, mergeBase);
    const areaByPrefix = new Map(baseEntries.map((entry) => [toIdPrefix(entry.id), toDecisionArea(entry.path)]));
    const baseIds = new Set(baseEntries.map(({ id }) => id));
    const joined = readJoinedTree(repoRoot, base);
    return {
        newEntries: readNewEntries(repoRoot, baseIds, areaByPrefix),
        inexactHeadings: readInexactHeadings(repoRoot, 'HEAD').filter(({ id }) =>
            !baseIds.has(id) && areaByPrefix.has(toIdPrefix(id))
        ),
        changedIndexLines: readChangedIndexLines(repoRoot, mergeBase).filter(({ id }) =>
            areaByPrefix.has(toIdPrefix(id))
        ),
        joinedEntries: readDecisionEntries(repoRoot, joined.tree),
        conflictsWithBase: joined.conflicts
    };
}

function readNewEntries(
    repoRoot: string,
    baseIds: ReadonlySet<string>,
    areaByPrefix: ReadonlyMap<string, string>
): readonly NewDecisionEntry[] {
    const titledPaths = readTitledPaths(repoRoot, 'HEAD');
    return readDecisionEntries(repoRoot, 'HEAD').flatMap((entry) => {
        const area = areaByPrefix.get(toIdPrefix(entry.id));
        return baseIds.has(entry.id) || area === undefined
            ? []
            : [{ ...entry, ownFilePath: toOwnFilePath(area, entry.id), hasTitle: titledPaths.has(entry.path) }];
    });
}

function readChangedIndexLines(repoRoot: string, mergeBase: string): readonly ChangedIndexLine[] {
    const baseLineByKey = new Map(
        readDecisionIndexLines(repoRoot, mergeBase).map((indexLine) => [toIndexKey(indexLine), indexLine.line])
    );
    return readDecisionIndexLines(repoRoot, 'HEAD')
        .map((indexLine) => ({ ...indexLine, baseLine: baseLineByKey.get(toIndexKey(indexLine)) }))
        .filter(({ line, baseLine }) => baseLine === undefined || toUnpadded(line) !== toUnpadded(baseLine));
}

function toIndexKey({ path, id }: DecisionEntry): string {
    return `${path}#${id}`;
}

/** The formatter pads a table's cells anew when a row changes. */
function toUnpadded(line: string): string {
    return line.replace(/\s+/gu, ' ');
}

function toIdPrefix(id: string): string {
    return id.replace(/\d+$/u, '');
}

function readJoinedTree(repoRoot: string, base: string): JoinedTree {
    const result = spawnSync('git', ['merge-tree', '--write-tree', '--no-messages', '--name-only', base, 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8'
    });
    // 0 is a clean merge and 1 one with conflicts, whose tree holds both sides of each.
    if (result.status !== 0 && result.status !== 1) {
        throw new Error(`Git could not join this branch with ${base}: ${result.error?.message ?? result.stderr}`);
    }
    return { tree: result.stdout.split('\n')[0], conflicts: result.status === 1 };
}
