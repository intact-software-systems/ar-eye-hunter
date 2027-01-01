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
    /** Whose product T runs. */
    readonly mainCommit: string;
    readonly productPaths: readonly string[];
    /** What makes the branch's product that of a way, in this order; F and EB run it as it is. */
    readonly patchPathsByWay: Readonly<Partial<Record<JointTrialWay, readonly string[]>>>;
    /** The one import of the harness that names a product file which lies elsewhere on `main`. */
    readonly importOnMain: { readonly path: string; readonly branch: string; readonly main: string; };
}

const PATCHES = 'plans/active/alm-edge-reliable-rtc-joint-trial';

export const JOINT_TRIAL_TREE_RULES: WayTreeRules = {
    mainCommit: '894c8f8a7',
    productPaths: ['packages/shared', 'packages/shared-web', 'packages/shared-server', 'apps'],
    patchPathsByWay: {
        O: [`${PATCHES}/o.patch`],
        OPlus: [`${PATCHES}/o.patch`, `${PATCHES}/step.patch`],
        M: [`${PATCHES}/m.patch`],
        M2: [`${PATCHES}/m.patch`],
        M2Plus: [
            `${PATCHES}/m.patch`,
            `${PATCHES}/step.patch`,
            `${PATCHES}/step-for-m.patch`,
            `${PATCHES}/path.patch`
        ]
    },
    importOnMain: {
        path: 'tests/playwright/alm/edge-reliable-rtc/closed-link/narrow-send-path.ts',
        branch: '@shared/al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts',
        main: '@shared/al-contracts/resolve-al-owned-child-peer-ids.ts'
    }
};

/** Which code a run was of. All ways but F and EB send by the same arm, so nothing in the run itself tells them apart. */
export interface WayOrigin {
    readonly way: JointTrialWay;
    /** Of the harness, the same for all ways. */
    readonly commit: string;
    /** Of all files of the product as they lay in the checkout. */
    readonly productHash: string;
}

export interface WayCheckoutInput {
    readonly checkout: string;
    readonly commit: string;
    readonly way: JointTrialWay;
    readonly rules: WayTreeRules;
}

/** Makes a worktree at `commit` whose files are those of the way. */
export async function openWayCheckout(input: WayCheckoutInput & { readonly repository: string; }): Promise<void> {
    const { repository, checkout, commit, way, rules } = input;
    const tree = await withOwnIndex(repository, async (git) => await writeWayTree(git, { commit, way, rules }));
    await runGit(repository, ['worktree', 'add', '--detach', checkout, commit]);
    await runGit(checkout, ['read-tree', '-u', '--reset', tree]);
}

/** Left, when the files are not exactly those of the way: which files differ. New ones count, ignored ones do not. */
export async function proveWayCheckout(
    { checkout, commit, way, rules }: WayCheckoutInput
): Promise<Either<string, WayOrigin>> {
    const head = await runGit(checkout, ['rev-parse', 'HEAD']);
    if (head !== commit) {
        return Either.ofLeft(`it is at ${head} and not at ${commit}`);
    }
    const [expected, found] = await Promise.all([
        withOwnIndex(checkout, async (git) => await writeWayTree(git, { commit, way, rules })),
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
    return Either.ofRight({ way, commit, productHash: createHash('sha256').update(product).digest('hex') });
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

type Git = (options: readonly string[], input?: string) => Promise<string>;

async function writeWayTree(git: Git, { commit, way, rules }: Omit<WayCheckoutInput, 'checkout'>): Promise<string> {
    await git(['read-tree', commit]);
    if (way === 'T') {
        await putProductOfMain(git, commit, rules);
    }
    for (const patchPath of rules.patchPathsByWay[way] ?? []) {
        await git(['apply', '--cached', '-'], `${await git(['show', `${commit}:${patchPath}`])}\n`);
    }
    return await git(['write-tree']);
}

async function putProductOfMain(
    git: Git,
    commit: string,
    { mainCommit, productPaths, importOnMain }: WayTreeRules
): Promise<void> {
    await git(['rm', '-r', '--cached', '--quiet', '--ignore-unmatch', '--', ...productPaths]);
    const files = await git(['ls-tree', '-r', mainCommit, '--', ...productPaths]);
    await git(['update-index', '--index-info'], `${files}\n`);
    const text = await git(['show', `${commit}:${importOnMain.path}`]);
    if (!text.includes(importOnMain.branch)) {
        throw new Error(`${importOnMain.path} does not import ${importOnMain.branch}`);
    }
    const changed = `${text.replace(importOnMain.branch, importOnMain.main)}\n`;
    const file = await git(['hash-object', '-w', '--stdin'], changed);
    await git(['update-index', '--cacheinfo', `100644,${file},${importOnMain.path}`]);
}

/** The checkout's own index stays as it is. */
async function withOwnIndex(checkout: string, work: (git: Git) => Promise<string>): Promise<string> {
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
