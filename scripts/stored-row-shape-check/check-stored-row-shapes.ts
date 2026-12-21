#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';

import {
    readChangedPathsBetweenRevisions,
    validateGitRevision
} from '../repository-changes/read-git-changes.mjs';
import { computeStoredRowShapeFindings, type StoredRowShapeFindings } from './compute-stored-row-shape-findings.ts';
import {
    computeStoredRowFieldListNames,
    computeStoredRowShapes,
    computeStoredRowVersion,
    type StoredRowSource
} from './compute-stored-row-shapes.ts';
import {
    decodeStoredRowShapeRegistry,
    isStoredRowStorePath,
    STORED_ROW_SHAPE_REGISTRY_PATH,
    type StoredRowShapeRegistry,
    type StoredRowStore
} from './stored-row-shape-registry.ts';

/** A path the range changed: its base path, or null when added, and its head path, or null when deleted. */
interface ChangedPath {
    readonly basePath: string | null;
    readonly headPath: string | null;
}

interface StoredRowRange {
    readonly repoRoot: string;
    readonly base: string;
    readonly head: string;
    readonly changes: readonly ChangedPath[];
    readonly registryChanged: boolean;
}

runStoredRowShapeCheck(process.argv.slice(2), process.cwd());

/** `<base> <head>`, and `--registry <file>` to replay a range whose head holds no registry. */
export function runStoredRowShapeCheck(args: readonly string[], repoRoot: string): void {
    const [base, head, flag, registryFile] = args;
    const replay = args.length === 4 && flag === '--registry';
    if ((args.length !== 2 && !replay) || base === undefined || head === undefined) {
        console.error('usage: check-stored-row-shapes.ts <base> <head> [--registry <file>]');
        process.exitCode = 1;
        return;
    }
    validateGitRevision(repoRoot, base);
    validateGitRevision(repoRoot, head, 'head');
    const registryText = replay && registryFile !== undefined
        ? readFileSync(registryFile, 'utf8')
        : readGitFile(repoRoot, head, STORED_ROW_SHAPE_REGISTRY_PATH);
    const registry = decodeStoredRowShapeRegistry(JSON.parse(registryText ?? 'null'));
    if (registry.left !== undefined) {
        console.error(`FAIL: stored-row-shape.registry-invalid: ${registry.left.join('; ')}`);
        process.exitCode = 1;
        return;
    }
    const range = readStoredRowRange(repoRoot, base, head);
    const results = registry.right.stores.map((store) => checkStore(range, store, registry.right));
    printResults(results);
}

function readStoredRowRange(repoRoot: string, base: string, head: string): StoredRowRange {
    const changes = (readChangedPathsBetweenRevisions(repoRoot, base, head) as readonly RawChange[]).map(toChangedPath);
    const registryChanged = changes.some((each) => each.headPath === STORED_ROW_SHAPE_REGISTRY_PATH);
    return { repoRoot, base, head, changes, registryChanged };
}

interface RawChange {
    readonly status: string;
    readonly path: string;
    readonly oldPath?: string;
}

function toChangedPath(change: RawChange): ChangedPath {
    if (change.status === 'A' || change.status.startsWith('C')) {
        return { basePath: null, headPath: change.path };
    }
    if (change.status === 'D') {
        return { basePath: change.path, headPath: null };
    }
    return { basePath: change.oldPath ?? change.path, headPath: change.path };
}

function checkStore(
    range: StoredRowRange,
    store: StoredRowStore,
    registry: StoredRowShapeRegistry
): StoredRowShapeFindings {
    const changes = range.changes.filter((each) =>
        [each.basePath, each.headPath].some((path) => path !== null && isStoredRowStorePath(store, path))
    );
    const changedPaths = new Set(changes.flatMap((each) => (each.headPath === null ? [] : [each.headPath])));
    const reviews = registry.reviews.filter((each) => {
        const path = each.decoder.slice(0, each.decoder.indexOf('#'));
        return isStoredRowStorePath(store, path) && (range.registryChanged || changedPaths.has(path));
    });
    if (changes.length === 0 && reviews.length === 0) {
        return { failures: [], passes: [] };
    }
    const baseSources = readSources(range, range.base, changes.map((each) => each.basePath));
    const reviewPaths = reviews.map((each) => each.decoder.slice(0, each.decoder.indexOf('#')));
    const headSources = readSources(range, range.head, [...new Set([...changedPaths, ...reviewPaths])]);
    const fieldListNames = new Set([
        ...computeStoredRowFieldListNames(readFieldListUsers(range, store), store),
        ...computeStoredRowFieldListNames(baseSources, store)
    ]);
    return computeStoredRowShapeFindings({
        store,
        base: computeStoredRowShapes(baseSources, store, fieldListNames),
        head: computeStoredRowShapes(headSources, store, fieldListNames),
        changedPaths,
        versionChanged: readVersion(range, range.base, store) !== readVersion(range, range.head, store),
        reviews
    });
}

/** The store's files at the head that call its field-list primitive. */
function readFieldListUsers(range: StoredRowRange, store: StoredRowStore): readonly StoredRowSource[] {
    const listed = runGit(range.repoRoot, [
        'grep',
        '-l',
        '-F',
        `${store.fieldListPrimitive}(`,
        range.head,
        '--',
        ...store.paths
    ], [1]);
    const paths = listed.split('\n').filter(Boolean).map((each) => each.slice(range.head.length + 1));
    return readSources(range, range.head, paths.filter((each) => isStoredRowStorePath(store, each)));
}

function readVersion(range: StoredRowRange, revision: string, store: StoredRowStore): string | null {
    const text = readGitFile(range.repoRoot, revision, store.version.path);
    return text === null ? null : computeStoredRowVersion(text, store.version.symbol);
}

function readSources(
    range: StoredRowRange,
    revision: string,
    paths: readonly (string | null)[]
): readonly StoredRowSource[] {
    return paths.flatMap((path) => {
        const text = path === null ? null : readGitFile(range.repoRoot, revision, path);
        return path === null || text === null ? [] : [{ path, text }];
    });
}

function readGitFile(repoRoot: string, revision: string, path: string): string | null {
    try {
        return execFileSync('git', ['show', `${revision}:${path}`], {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 64 * 1024 * 1024
        });
    }
    catch {
        return null;
    }
}

/** Git's output; an exit status in `quiet` (such as `git grep` finding nothing) answers empty output. */
function runGit(repoRoot: string, args: readonly string[], quiet: readonly number[]): string {
    try {
        return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    }
    catch (error) {
        const status = typeof error === 'object' && error !== null ? Reflect.get(error, 'status') : undefined;
        if (typeof status === 'number' && quiet.includes(status)) {
            return '';
        }
        throw error;
    }
}

function printResults(results: readonly StoredRowShapeFindings[]): void {
    const failures = results.flatMap((each) => each.failures);
    for (const pass of results.flatMap((each) => each.passes)) {
        console.log(pass);
    }
    for (const failure of failures) {
        console.error(`FAIL: ${failure}`);
    }
    console.log(
        failures.length === 0
            ? 'PASS: stored-row shapes'
            : `FAIL: stored-row shapes (${failures.length} finding${failures.length === 1 ? '' : 's'})`
    );
    process.exitCode = failures.length === 0 ? 0 : 1;
}
