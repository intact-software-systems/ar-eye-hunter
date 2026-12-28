import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';
import { readMergeBase } from '../repository-changes/read-git-changes.mjs';
import { readFormattableChanges } from './read-formattable-changes.mjs';
import { runDprintOnFiles } from './run-dprint.mjs';

const dprintUnformattedStatus = 20;

/**
 * Splits the unformatted files of a branch into the ones it must fix (new, or formatted at the merge
 * base) and the ones that were already unformatted there (TOOL4). Throws when dprint cannot check a file.
 */
export function readChangedFormat(repoRoot, base) {
    const mergeBase = readMergeBase(repoRoot, base, 'HEAD');
    const changes = readFormattableChanges(repoRoot, mergeBase);
    const unformattedPaths = readUnformattedPaths(
        repoRoot,
        changes.map((change) => change.path),
        'dprint could not check the files of this branch.'
    );
    const unformatted = changes.filter((change) => unformattedPaths.has(change.path));
    const unformattedBasePaths = readUnformattedBasePaths(
        repoRoot,
        mergeBase,
        unformatted.map(toBasePath).filter(Boolean)
    );
    const wasUnformatted = (change) => unformattedBasePaths.has(toBasePath(change));
    return {
        changedCount: changes.length,
        mustFix: unformatted.filter((change) => !wasUnformatted(change)).map((change) => change.path),
        alreadyUnformatted: unformatted.filter(wasUnformatted).map((change) => change.path)
    };
}

/** Checks the merge base's versions in a directory of their own, by the merge base's own `dprint.json`. */
function readUnformattedBasePaths(repoRoot, mergeBase, basePaths) {
    if (basePaths.length === 0) {
        return new Set();
    }
    // dprint prints real paths, and the temporary directory can be a symlink.
    const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'merge-base-format-')));
    try {
        for (const file of ['dprint.json', ...basePaths]) {
            const target = path.join(directory, file);
            mkdirSync(path.dirname(target), { recursive: true });
            writeFileSync(target, readFileAtRevision(repoRoot, mergeBase, file));
        }
        return readUnformattedPaths(
            directory,
            basePaths,
            'dprint could not check the merge base\'s version of these files. ' +
                'That version is not read once the branch\'s file is formatted: run `npx dprint fmt <file>`.'
        );
    }
    finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

function readFileAtRevision(repoRoot, revision, file) {
    return execFileSync('git', ['cat-file', 'blob', `${revision}:${file}`], {
        cwd: repoRoot,
        maxBuffer: commandOutputMaxBuffer
    });
}

function readUnformattedPaths(directory, files, failureMessage) {
    const result = runDprintOnFiles(directory, ['check', '--list-different'], files);
    if (result.status !== 0 && result.status !== dprintUnformattedStatus) {
        const output = (result.error?.message ?? result.stderr).trim().replaceAll(`${directory}${path.sep}`, '');
        const shfmtAdvice = output.includes('Cannot start formatter process')
            ? ' Install shfmt and put it on PATH.'
            : '';
        throw new Error(`${failureMessage}${shfmtAdvice}\n${output}`);
    }
    const unformatted = result.stdout.split('\n').filter(Boolean).map((file) =>
        path.relative(directory, file).replaceAll(path.sep, '/')
    );
    const unexpected = unformatted.filter((file) => !files.includes(file));
    if (unexpected.length > 0) {
        throw new Error(`dprint named files it was not given: ${unexpected.join(', ')}`);
    }
    return new Set(unformatted);
}

/** A copy is a new file; only a rename or an edit has a file of its own at the merge base. */
function toBasePath(change) {
    if (change.status.startsWith('R')) {
        return change.oldPath;
    }
    return change.status === 'M' ? change.path : undefined;
}
