import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';

export interface BuildCheckout {
    readonly directory: string;
    readonly commitId: string;
    readonly committedAtEpochMs: number;
}

const COMMITTED_AT_EPOCH_SECONDS = 1_799_999_000;

/** A git checkout of one commit with a known committer time, as the rollout's unit writer reads its build from. */
export async function createBuildCheckout(context: TestContext): Promise<BuildCheckout> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-build-checkout-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const git = (args: readonly string[]) =>
        runOwnedTestProcess(context, {
            executable: 'git',
            args: ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', ...args],
            options: {
                cwd: directory,
                env: { PATH: process.env.PATH, GIT_COMMITTER_DATE: `@${COMMITTED_AT_EPOCH_SECONDS} +0000` }
            }
        });
    await git(['init', '--quiet']);
    await git(['commit', '--quiet', '--allow-empty', '-m', 'build']);
    return {
        directory,
        commitId: (await git(['rev-parse', 'HEAD'])).stdout.trim(),
        committedAtEpochMs: COMMITTED_AT_EPOCH_SECONDS * 1000
    };
}
