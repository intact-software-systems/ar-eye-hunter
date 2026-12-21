import { execFileSync } from 'node:child_process';

import { Either } from '../../packages/shared/resilience/Either.ts';
import {
    readChangedPathsBetweenRevisions,
    readMergeBase,
    type GitChange
} from '../repository-changes/read-git-changes.mjs';
import {
    computeStoredRowShapeFindings,
    type StoredRowShapeFindings,
    type StoredRowVersions
} from './compute-stored-row-shape-findings.ts';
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
    /** The merge base of the base and the head the caller named. */
    readonly base: string;
    readonly head: string;
    readonly changes: readonly ChangedPath[];
    readonly registryChanged: boolean;
}

/** The paths of a store's changed files, and of the files its reviews name, to read at each revision. */
interface StoredRowStorePaths {
    readonly base: readonly (string | null)[];
    readonly head: readonly string[];
}

interface StoredRowStoreSources {
    readonly base: readonly StoredRowSource[];
    readonly head: readonly StoredRowSource[];
    /** The store's files at the head that pass field lists into its field-list primitive. */
    readonly fieldListUsers: readonly StoredRowSource[];
    readonly version: StoredRowVersions;
}

/** A file's text at a revision, null when the revision has no such file; or the `read-failed` finding. */
type GitFileRead = Either<string, string | null>;

const EMPTY_FINDINGS: StoredRowShapeFindings = { failures: [], passes: [] };

/**
 * The findings of the range from the merge base of `base` and `head` to `head`, read from Git, never the working
 * tree. A revision Git does not know, or two revisions with no merge base, throws.
 */
export function readStoredRowShapeFindings(repoRoot: string, base: string, head: string): StoredRowShapeFindings {
    const mergeBase = readMergeBase(repoRoot, base, head);
    const registryText = readGitFile(repoRoot, head, STORED_ROW_SHAPE_REGISTRY_PATH);
    if (registryText.left !== undefined) {
        return { failures: [registryText.left], passes: [] };
    }
    const registry = decodeStoredRowShapeRegistry(registryText.right ?? 'null');
    const declared = registry.right;
    if (declared === undefined) {
        return { failures: [`stored-row-shape.registry-invalid: ${(registry.left ?? []).join('; ')}`], passes: [] };
    }
    const range = readStoredRowRange(repoRoot, mergeBase, head);
    const results = declared.stores.map((store) => readStoreFindings(range, store, declared));
    return {
        failures: results.flatMap((each) => each.failures),
        passes: results.flatMap((each) => each.passes)
    };
}

function readStoredRowRange(repoRoot: string, base: string, head: string): StoredRowRange {
    const changes = readChangedPathsBetweenRevisions(repoRoot, base, head).map(toChangedPath);
    const registryChanged = changes.some((each) => each.headPath === STORED_ROW_SHAPE_REGISTRY_PATH);
    return { repoRoot, base, head, changes, registryChanged };
}

function toChangedPath(change: GitChange): ChangedPath {
    if (change.status === 'A' || change.status.startsWith('C')) {
        return { basePath: null, headPath: change.path };
    }
    if (change.status === 'D') {
        return { basePath: change.path, headPath: null };
    }
    return { basePath: change.oldPath ?? change.path, headPath: change.path };
}

function readStoreFindings(
    range: StoredRowRange,
    store: StoredRowStore,
    registry: StoredRowShapeRegistry
): StoredRowShapeFindings {
    const changes = range.changes.filter((each) =>
        [each.basePath, each.headPath].some((path) => path !== null && isStoredRowStorePath(store, path))
    );
    const changedPaths = new Set(changes.flatMap((each) => (each.headPath === null ? [] : [each.headPath])));
    const reviews = registry.reviews.filter((each) => {
        const path = toDecoderPath(each.decoder);
        return isStoredRowStorePath(store, path) && (range.registryChanged || changedPaths.has(path));
    });
    if (changes.length === 0 && reviews.length === 0) {
        return EMPTY_FINDINGS;
    }
    const reviewPaths = reviews.map((each) => toDecoderPath(each.decoder));
    const sources = readStoreSources(range, store, {
        base: changes.map((each) => each.basePath),
        head: [...new Set([...changedPaths, ...reviewPaths])]
    });
    if (sources.right === undefined) {
        return { failures: sources.left ?? [], passes: [] };
    }
    const { base, head, fieldListUsers, version } = sources.right;
    const fieldListNames = new Set([
        ...computeStoredRowFieldListNames(fieldListUsers, store),
        ...computeStoredRowFieldListNames(base, store)
    ]);
    return computeStoredRowShapeFindings({
        store,
        base: computeStoredRowShapes(base, store, fieldListNames),
        head: computeStoredRowShapes(head, store, fieldListNames),
        changedPaths,
        version,
        reviews
    });
}

/** The store's files to compare and its version constant at both revisions, or every read failure. */
function readStoreSources(
    range: StoredRowRange,
    store: StoredRowStore,
    paths: StoredRowStorePaths
): Either<readonly string[], StoredRowStoreSources> {
    const base = readSources(range.repoRoot, range.base, paths.base);
    const head = readSources(range.repoRoot, range.head, paths.head);
    const fieldListUsers = readFieldListUsers(range, store);
    const baseVersion = readVersion(range.repoRoot, range.base, store);
    const headVersion = readVersion(range.repoRoot, range.head, store);
    const failures = [base, head, fieldListUsers, baseVersion, headVersion]
        .flatMap((each) => (each.left === undefined ? [] : [each.left]));
    if (failures.length > 0) {
        return Either.ofLeft(failures);
    }
    return Either.ofRight({
        base: base.right ?? [],
        head: head.right ?? [],
        fieldListUsers: fieldListUsers.right ?? [],
        version: { base: baseVersion.right ?? null, head: headVersion.right ?? null }
    });
}

/** The store's files at the head that call its field-list primitive. */
function readFieldListUsers(range: StoredRowRange, store: StoredRowStore): Either<string, readonly StoredRowSource[]> {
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
    return readSources(range.repoRoot, range.head, paths.filter((each) => isStoredRowStorePath(store, each)));
}

/** The version constant's token text, or null when the revision does not declare it in the registry's file. */
function readVersion(repoRoot: string, revision: string, store: StoredRowStore): Either<string, string | null> {
    const text = readGitFile(repoRoot, revision, store.version.path);
    if (text.left !== undefined) {
        return Either.ofLeft(text.left);
    }
    return Either.ofRight(text.right === null ? null : computeStoredRowVersion(text.right ?? '', store.version.symbol));
}

/** The files present at the revision; a path the revision lacks is left out, and the first read failure returned. */
function readSources(
    repoRoot: string,
    revision: string,
    paths: readonly (string | null)[]
): Either<string, readonly StoredRowSource[]> {
    const sources: StoredRowSource[] = [];
    for (const path of paths) {
        const text = path === null
            ? Either.ofRight<string, string | null>(null)
            : readGitFile(repoRoot, revision, path);
        if (text.left !== undefined) {
            return Either.ofLeft(text.left);
        }
        if (path !== null && text.right !== null && text.right !== undefined) {
            sources.push({ path, text: text.right });
        }
    }
    return Either.ofRight(sources);
}

/** Absent only when the revision's tree has no entry at the path; any other Git failure is `read-failed`. */
function readGitFile(repoRoot: string, revision: string, path: string): GitFileRead {
    try {
        const listed = runGit(repoRoot, ['ls-tree', '--name-only', '-z', revision, '--', path], []);
        if (!listed.split('\0').includes(path)) {
            return Either.ofRight(null);
        }
        return Either.ofRight(runGit(repoRoot, ['show', `${revision}:${path}`], []));
    }
    catch (error) {
        const stderr = typeof error === 'object' && error !== null ? Reflect.get(error, 'stderr') : undefined;
        const cause = typeof stderr === 'string' && stderr.trim() !== '' ? stderr.trim().split('\n')[0] : String(error);
        return Either.ofLeft(`stored-row-shape.read-failed: ${revision}:${path}: ${cause}`);
    }
}

/** Git's output; an exit status in `quiet` (such as `git grep` finding nothing) answers empty output. */
function runGit(repoRoot: string, args: readonly string[], quiet: readonly number[]): string {
    try {
        return execFileSync('git', args, {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 64 * 1024 * 1024
        });
    }
    catch (error) {
        const status = typeof error === 'object' && error !== null ? Reflect.get(error, 'status') : undefined;
        if (typeof status === 'number' && quiet.includes(status)) {
            return '';
        }
        throw error;
    }
}

function toDecoderPath(decoder: string): string {
    return decoder.slice(0, decoder.indexOf('#'));
}
