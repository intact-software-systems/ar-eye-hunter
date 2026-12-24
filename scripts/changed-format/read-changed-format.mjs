import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';
import { readMergeBase } from '../repository-changes/read-git-changes.mjs';
import { readFormattableChanges } from './read-formattable-changes.mjs';
import { runDprintOnContent, runDprintOnFiles } from './run-dprint.mjs';

const dprintUnformattedStatus = 20;

/**
 * Splits the unformatted files of a branch into the ones it must fix (new, or formatted at the merge
 * base) and the ones that were already unformatted there (TOOL2). Throws when dprint cannot check a file.
 */
export function readChangedFormat(repoRoot, base) {
    const mergeBase = readMergeBase(repoRoot, base, 'HEAD');
    const changes = readFormattableChanges(repoRoot, mergeBase);
    const unformattedPaths = readUnformattedPaths(repoRoot, changes.map((change) => change.path));
    const unformatted = changes.filter((change) => unformattedPaths.has(change.path));
    if (unformatted.length !== unformattedPaths.size) {
        throw new Error(`dprint named files outside the changed ones: ${[...unformattedPaths].join(', ')}`);
    }
    const alreadyUnformatted = unformatted.filter((change) => wasUnformatted(repoRoot, mergeBase, change));
    return {
        changedCount: changes.length,
        mustFix: unformatted.filter((change) => !alreadyUnformatted.includes(change)).map((change) => change.path),
        alreadyUnformatted: alreadyUnformatted.map((change) => change.path)
    };
}

function readUnformattedPaths(repoRoot, files) {
    const result = runDprintOnFiles(repoRoot, ['check', '--list-different'], files);
    if (result.status !== 0 && result.status !== dprintUnformattedStatus) {
        throw toDprintError(result);
    }
    return new Set(
        result.stdout.split('\n').filter(Boolean).map((file) => path.relative(repoRoot, file).replaceAll(path.sep, '/'))
    );
}

function wasUnformatted(repoRoot, mergeBase, change) {
    const basePath = toBasePath(change);
    if (basePath === undefined) {
        return false;
    }
    const content = execFileSync('git', ['show', `${mergeBase}:${basePath}`], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: commandOutputMaxBuffer
    });
    const result = runDprintOnContent(repoRoot, basePath, content);
    if (result.status !== 0) {
        throw toDprintError(result);
    }
    return result.stdout !== content;
}

/** A copy is a new file; only a rename or an edit has a file of its own at the merge base. */
function toBasePath(change) {
    if (change.status.startsWith('R')) {
        return change.oldPath;
    }
    return change.status === 'M' ? change.path : undefined;
}

function toDprintError(result) {
    const output = (result.error?.message ?? result.stderr).trim();
    return new Error(
        `dprint could not check every changed file (exit ${result.status ?? result.signal}). ` +
            `It needs shfmt on PATH for .sh and .bash files.\n${output}`
    );
}
