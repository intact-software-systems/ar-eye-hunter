import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { Either } from '@shared/resilience/Either.ts';

import type { JointTrialWay } from './to-joint-trial-runs.ts';

const runFile = promisify(execFile);
const MOST_OUTPUT_BYTES = 256 * 1024 * 1024;

export interface WayTreeRules {
    /** The product that the ways stand on, and that T runs as it is. */
    readonly mainCommit: string;
    /** #1626, whose product Edge runs as it is. It has to stand on `mainCommit`. */
    readonly edgeCommit: string;
    /** The product and its own tests. Everything else in a checkout is the harness, the same for all ways. */
    readonly productPaths: readonly string[];
    /** What makes the product of `main` that of a way, in this order. */
    readonly patchPathsByWay: Readonly<Partial<Record<JointTrialWay, readonly string[]>>>;
    /** Lets a server read the oldest message first. The product's pages keep their own order under it. */
    readonly oldestFirstPatchPath: string;
}

const FETCHED_MAIN = 'refs/remotes/origin/main';
const PATCHES = 'plans/active/alm-edge-reliable-rtc-joint-trial';

export const JOINT_TRIAL_TREE_RULES: WayTreeRules = {
    mainCommit: 'e83ba0ea35851d30d3ce6412526b24eddf3aeea0',
    edgeCommit: '4e5b622a854f408bf99093adac80e521031a1e5d',
    productPaths: [
        'apps',
        'packages/shared',
        'packages/shared-web',
        'packages/shared-server',
        'packages/tests/shared',
        'packages/tests/shared-web',
        'packages/tests/shared-server'
    ],
    patchPathsByWay: {
        OPlus: [`${PATCHES}/o.patch`, `${PATCHES}/step.patch`],
        M2Plus: [
            `${PATCHES}/o.patch`,
            `${PATCHES}/step.patch`,
            `${PATCHES}/m2.patch`,
            `${PATCHES}/path-rule.patch`
        ]
    },
    oldestFirstPatchPath: `${PATCHES}/order.patch`
};

/** The code of a way, and whether its server reads the oldest message first. Each has a checkout of its own. */
export type WayCheckoutName = JointTrialWay | `${JointTrialWay}-oldest-first`;

export function toWayCheckoutName(way: JointTrialWay, readsOldestFirst: boolean): WayCheckoutName {
    return readsOldestFirst ? `${way}-oldest-first` : way;
}

/** Which code a run was of. T, OPlus and M2Plus send by the same arm, so nothing in the run itself tells them apart. */
export interface WayOrigin {
    readonly way: JointTrialWay;
    readonly checkout: WayCheckoutName;
    /** Of the harness, the same for all ways. */
    readonly commit: string;
    /** Of all files of the product as they lay in the checkout. */
    readonly productHash: string;
}

export interface WayCheckoutInput {
    readonly checkout: string;
    readonly commit: string;
    readonly way: JointTrialWay;
    readonly readsOldestFirst: boolean;
    readonly rules: WayTreeRules;
}

/** Makes a worktree at `commit` whose files are those of the way. */
export async function openWayCheckout(input: WayCheckoutInput & { readonly repository: string; }): Promise<void> {
    const { repository, checkout, commit } = input;
    await assertEdgeStandsOnMain(repository, input.rules);
    const tree = await withOwnIndex(repository, async (git) => await writeWayTree(git, input));
    await runGit(repository, ['worktree', 'add', '--detach', checkout, commit]);
    await runGit(checkout, ['read-tree', '-u', '--reset', tree]);
}

/**
 * Else the ways would differ by what `main` changed in between, and their lines would be counted against two bases. What
 * Edge stands on is the newest commit of `main` in it, so the fetched `main` is asked.
 */
export async function assertEdgeStandsOnMain(
    repository: string,
    { mainCommit, edgeCommit }: Pick<WayTreeRules, 'mainCommit' | 'edgeCommit'>
): Promise<void> {
    const fetchedMain = await runGit(repository, ['rev-parse', '--verify', `${FETCHED_MAIN}^{commit}`]).catch(() => {
        throw new Error(`Nothing tells what Edge stands on without ${FETCHED_MAIN}: git fetch origin main`);
    });
    const base = await runGit(repository, ['merge-base', edgeCommit, fetchedMain]);
    if (base !== mainCommit) {
        throw new Error(`Edge stands on ${base} and the other ways on ${mainCommit}`);
    }
}

/** Left, when the files are not exactly those of the way: which files differ. New ones count, ignored ones do not. */
export async function proveWayCheckout(input: WayCheckoutInput): Promise<Either<string, WayOrigin>> {
    const { checkout, commit, way, readsOldestFirst, rules } = input;
    const head = await runGit(checkout, ['rev-parse', 'HEAD']);
    if (head !== commit) {
        return Either.ofLeft(`it is at ${head} and not at ${commit}`);
    }
    const [expected, found] = await Promise.all([
        withOwnIndex(checkout, async (git) => await writeWayTree(git, input)),
        withOwnIndex(checkout, async (git) => {
            await git(['read-tree', commit]);
            await git(['add', '--all', '--', '.']);
            return await git(['write-tree']);
        })
    ]);
    if (expected !== found) {
        return Either.ofLeft(await runGit(checkout, ['diff', '--name-status', '--no-renames', expected, found]));
    }
    const product = await runGit(checkout, ['ls-tree', found, '--', ...rules.productPaths]);
    return Either.ofRight({
        way,
        checkout: toWayCheckoutName(way, readsOldestFirst),
        commit,
        productHash: createHash('sha256').update(product).digest('hex')
    });
}

/** Undefined when the checkout's packages are its own: those of a borrowed `node_modules` would be another way's code. */
export function findForeignPackages(checkout: string): string | undefined {
    const installed = join(checkout, 'node_modules/@ar-eye-hunter/shared-server');
    if (!existsSync(installed)) {
        return 'its packages are not installed';
    }
    return realpathSync(installed) === realpathSync(join(checkout, 'packages/shared-server'))
        ? undefined
        : `its node_modules lead to ${realpathSync(installed)}`;
}

export type Git = (options: readonly string[], input?: string) => Promise<string>;

async function writeWayTree(git: Git, input: Omit<WayCheckoutInput, 'checkout'>): Promise<string> {
    const { commit, way, readsOldestFirst, rules } = input;
    const { mainCommit, edgeCommit, productPaths, patchPathsByWay, oldestFirstPatchPath } = rules;
    await git(['read-tree', commit]);
    await git(['rm', '-r', '--cached', '--force', '--quiet', '--ignore-unmatch', '--', ...productPaths]);
    const files = await git(['ls-tree', '-r', way === 'Edge' ? edgeCommit : mainCommit, '--', ...productPaths]);
    await git(['update-index', '--index-info'], `${files}\n`);
    for (const patchPath of [...patchPathsByWay[way] ?? [], ...(readsOldestFirst ? [oldestFirstPatchPath] : [])]) {
        await applyPatch(git, commit, patchPath);
    }
    return await git(['write-tree']);
}

/** To the files in `git`'s index. The patch is read from `commit`. */
export async function applyPatch(git: Git, commit: string, patchPath: string): Promise<void> {
    await git(['apply', '--cached', '-'], `${await git(['show', `${commit}:${patchPath}`])}\n`);
}

/** The checkout's own index stays as it is. */
export async function withOwnIndex<Result>(checkout: string, work: (git: Git) => Promise<Result>): Promise<Result> {
    const directory = await mkdtemp(join(tmpdir(), 'joint-trial-index-'));
    try {
        return await work(async (options, input) =>
            await runGit(checkout, options, { indexPath: join(directory, 'index'), input })
        );
    }
    finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export async function runGit(
    directory: string,
    options: readonly string[],
    { indexPath, input }: { readonly indexPath?: string; readonly input?: string | undefined; } = {}
): Promise<string> {
    const running = runFile('git', options, {
        cwd: directory,
        maxBuffer: MOST_OUTPUT_BYTES,
        env: { ...process.env, ...(indexPath !== undefined && { GIT_INDEX_FILE: indexPath }) }
    });
    // A git that reads no input may have ended by now; how it ended tells whether it did its work.
    running.child.stdin!.on('error', () => undefined);
    running.child.stdin!.end(input);
    return (await running).stdout.replace(/\n$/, '');
}
