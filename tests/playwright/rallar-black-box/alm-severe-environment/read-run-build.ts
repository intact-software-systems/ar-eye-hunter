import { execFileSync } from 'node:child_process';

import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { AlmSevereRunBuild } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/create-alm-severe-run-file.ts';

/** Answers what git prints for the arguments, and throws when git fails. */
export type ReadGit = (args: readonly string[]) => string;

const COMMIT_ID = /^[0-9a-f]{40}$/;
const MAIN_REF = 'origin/main';

/**
 * The build of the checkout, read from git and not from a page. The left names each commit git cannot state: figures
 * compare only between runs built on one main commit, so a run that cannot name its own is not to be made.
 */
export function readRunBuild(readGit: ReadGit): Either<readonly string[], AlmSevereRunBuild> {
    const commit = readCommitId(readGit, ['rev-parse', 'HEAD'], 'the commit of the checkout');
    const mainCommit = readCommitId(
        readGit,
        ['merge-base', 'HEAD', MAIN_REF],
        `the commit of ${MAIN_REF} the checkout was built on`
    );
    if (commit.right === undefined || mainCommit.right === undefined) {
        return Either.ofLeft([commit.left, mainCommit.left].filter((issue) => issue !== undefined));
    }
    return Either.ofRight({
        commit: commit.right,
        mainCommit: mainCommit.right,
        hasUncommittedChanges: readGit(['status', '--porcelain']).trim().length > 0
    });
}

export function readDefaultRunBuild(): Either<readonly string[], AlmSevereRunBuild> {
    return readRunBuild((args) => execFileSync('git', args, { encoding: 'utf8' }));
}

function readCommitId(readGit: ReadGit, args: readonly string[], subject: string): Either<string, string> {
    const command = `git ${args.join(' ')}`;
    try {
        const printed = readGit(args).trim();
        return COMMIT_ID.test(printed)
            ? Either.ofRight(printed)
            : Either.ofLeft(`${subject} cannot be read: ${command} printed "${printed}", which is no commit.`);
    }
    catch (error) {
        return Either.ofLeft(`${subject} cannot be read: ${command} failed: ${toError(error).message.trim()}`);
    }
}
