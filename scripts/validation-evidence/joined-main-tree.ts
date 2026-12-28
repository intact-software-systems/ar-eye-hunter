import { execFileSync, spawnSync } from 'node:child_process';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';
import { computeBuildAffectingTreeDigest, isBuildAffectingPath, isDependencyPath } from './build-affecting-tree.mjs';

interface JoinedMainTreeInput {
    readonly repoRoot: string;
    readonly mainRef: string;
    readonly greenHead: string;
    readonly candidateHead: string;
}

/** What Git's own merge of an earlier green head and the merged `main` commit gives, or why that says nothing. */
export type JoinedMainTree =
    | { readonly joined: true; readonly buildTreeDigest: string; }
    | { readonly joined: false; readonly reason: string; };

/**
 * Computes the build-affecting tree a candidate has when a person resolved nothing but documents in it: the
 * automatic merge of the green head and the newest `main` commit the candidate contains (TOOL7).
 */
export function readJoinedMainTree(
    { repoRoot, mainRef, greenHead, candidateHead }: JoinedMainTreeInput
): JoinedMainTree {
    const mainCommits = readMergeBases(repoRoot, mainRef, candidateHead);
    if (mainCommits.length !== 1) {
        return { joined: false, reason: 'main-merge-not-computable' };
    }
    const merge = spawnSync(
        'git',
        ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', greenHead, mainCommits[0]!],
        { cwd: repoRoot, encoding: 'utf8', maxBuffer: commandOutputMaxBuffer }
    );
    if (merge.status !== 0 && merge.status !== 1) {
        return { joined: false, reason: 'main-merge-not-computable' };
    }
    const [tree, ...conflictedPaths] = merge.stdout.split('\0').filter(Boolean);
    if (conflictedPaths.some(isBuildAffectingPath)) {
        return { joined: false, reason: 'main-merge-conflicts-in-build-affecting-files' };
    }
    if (readChangedPaths(repoRoot, greenHead, tree!).some(isDependencyPath)) {
        return { joined: false, reason: 'main-merge-changes-dependencies' };
    }
    return { joined: true, buildTreeDigest: computeBuildAffectingTreeDigest({ repoRoot, headSha: tree! }) };
}

function readMergeBases(repoRoot: string, mainRef: string, candidateHead: string): readonly string[] {
    const result = spawnSync('git', ['merge-base', '--all', mainRef, candidateHead], {
        cwd: repoRoot,
        encoding: 'utf8'
    });
    return result.status === 0 ? result.stdout.split('\n').filter(Boolean) : [];
}

function readChangedPaths(repoRoot: string, from: string, to: string): readonly string[] {
    return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', from, to], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: commandOutputMaxBuffer
    }).split('\0').filter(Boolean);
}
