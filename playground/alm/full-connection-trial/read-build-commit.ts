import { execFileSync } from 'node:child_process';

/** The checked-out commit, and `+changed` when a file of the product differs from it. */
export function readBuildCommit(repository: string): string {
    const git = (...args: readonly string[]) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
    const changed = git('status', '--porcelain', '--', 'packages', 'apps');
    return `${git('rev-parse', 'HEAD')}${changed === '' ? '' : '+changed'}`;
}
