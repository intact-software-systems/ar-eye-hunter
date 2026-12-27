#!/usr/bin/env node

import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { resolveFjordfallSelection } from './fjordfall-lane-selection/resolve-fjordfall-selection.ts';
import { readChangedPathsBetweenRevisions, readMergeBase } from './repository-changes/read-git-changes.mjs';

interface ChangedPath {
    readonly path: string;
    readonly oldPath?: string;
}

try {
    const { values } = parseArgs({
        options: { base: { type: 'string', default: '' }, head: { type: 'string', default: '' } },
        strict: true
    });
    const repoRoot = process.cwd();
    // From the merge base, so a branch behind its base is not charged with what the base changed since.
    const mergeBase = readMergeBase(repoRoot, values.base, values.head);
    const changes: readonly ChangedPath[] = readChangedPathsBetweenRevisions(repoRoot, mergeBase, values.head);
    const changedPaths = changes.flatMap((change) =>
        change.oldPath === undefined ? [change.path] : [change.oldPath, change.path]
    );
    const selection = resolveFjordfallSelection(changedPaths);

    const githubOutputPath = process.env.GITHUB_OUTPUT;
    if (githubOutputPath !== undefined && githubOutputPath.length > 0) {
        appendFileSync(githubOutputPath, `run_fjordfall=${String(selection.runFjordfall)}\n`, 'utf8');
    }
    console.log(
        selection.runFjordfall
            ? `SELECTED: Fjordfall browser tests for ${selection.decidingPaths.join(', ')}`
            : 'SKIPPED: every changed path cannot change Fjordfall'
    );
}
catch (error) {
    console.error(`FAIL: Fjordfall selection: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
}
