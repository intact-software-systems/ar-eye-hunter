import { readChangedPaths } from '../repository-changes/read-git-changes.mjs';

const regularFileModePrefix = '100';

/**
 * The files that differ between a base and the worktree and still exist as regular files. Which of
 * them are formatted is not decided here: dprint skips what `dprint.json` excludes or has no plugin for.
 */
export function readFormattableChanges(repoRoot, base) {
    return readChangedPaths(repoRoot, base).filter((change) => change.newMode.startsWith(regularFileModePrefix));
}
