import { readChangedPathsBetweenRevisions, readMergeBase } from '../repository-changes/read-git-changes.mjs';
import { resolveLaneSelection, type LaneSelection } from './resolve-lane-selection.ts';

export interface PullRequestHead {
    readonly repoRoot: string;
    readonly mainRef: string;
    readonly head: string;
}

/**
 * The lanes that what a head changes on `main` can change. It compares with `main` and never with the base branch of the
 * pull request: a stacked pull request keeps its tree when it is retargeted to `main`, so the evidence of its run is
 * reused for everything it then changes on `main` (TOOL9).
 */
export function readLaneSelection({ repoRoot, mainRef, head }: PullRequestHead): LaneSelection {
    const changes: readonly { readonly path: string; readonly oldPath?: string; }[] = readChangedPathsBetweenRevisions(
        repoRoot,
        readMergeBase(repoRoot, mainRef, head),
        head
    );
    return resolveLaneSelection(
        changes.flatMap(({ oldPath, path }) => oldPath === undefined ? [path] : [oldPath, path])
    );
}
