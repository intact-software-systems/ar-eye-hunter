import { spawnSync } from 'node:child_process';

import { readMergeBase } from '../repository-changes/read-git-changes.mjs';
import {
    readDecisionEntries,
    readIndexedDecisions,
    toDecisionArea,
    toOwnFilePath,
    type DecisionEntry
} from './read-decision-entries.ts';

export interface NewDecisionEntry extends DecisionEntry {
    readonly ownFilePath: string;
}

export interface DecisionRecordChange {
    /** Entries this branch adds to an existing area, each with the file of its own that the README asks for. */
    readonly newEntries: readonly NewDecisionEntry[];
    /** Lines this branch adds to an area's index for those entries. */
    readonly newIndexLines: readonly DecisionEntry[];
    /** Entry headings of the tree that merging this branch into the base gives. */
    readonly joinedEntries: readonly DecisionEntry[];
    readonly conflictsWithBase: boolean;
}

export function readDecisionRecordChange(repoRoot: string, base: string): DecisionRecordChange {
    const mergeBase = readMergeBase(repoRoot, base, 'HEAD');
    const baseEntries = readDecisionEntries(repoRoot, mergeBase);
    const baseIds = new Set(baseEntries.map(({ id }) => id));
    const areaByPrefix = new Map(baseEntries.map((entry) => [toIdPrefix(entry.id), toDecisionArea(entry.path)]));
    const newEntries = readDecisionEntries(repoRoot, 'HEAD').flatMap((entry) => {
        const area = areaByPrefix.get(toIdPrefix(entry.id));
        return baseIds.has(entry.id) || area === undefined
            ? []
            : [{ ...entry, ownFilePath: toOwnFilePath(area, entry.id) }];
    });
    const newIds = new Set(newEntries.map(({ id }) => id));
    const joined = readJoinedTree(repoRoot, base);
    return {
        newEntries,
        newIndexLines: readIndexedDecisions(repoRoot, 'HEAD').filter(({ id }) => newIds.has(id)),
        joinedEntries: readDecisionEntries(repoRoot, joined.tree),
        conflictsWithBase: joined.conflicts
    };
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

interface JoinedTree {
    readonly tree: string;
    readonly conflicts: boolean;
}
