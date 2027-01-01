import {
    judgeMigrationAt,
    MIGRATIONS_DIRECTORY,
    readGit,
    readMergedPullRequests,
    toMigrationName
} from './read-migrations.ts';

interface CrossedMigration {
    readonly name: string;
    /** A commit that holds the migration as it ran. */
    readonly revision: string;
    readonly isChanged: boolean;
}

const [repositoryRoot, earlierCommit, runningCommit] = process.argv.slice(2);
if (repositoryRoot === undefined || earlierCommit === undefined || runningCommit === undefined) {
    throw new Error('usage: judge-undo.ts <repository> <commit to return to> <running commit>');
}
printUndoJudgement(repositoryRoot, earlierCommit, runningCommit);

/**
 * Prints the migrations of the running commit that the earlier build does not know and works with, then those that forbid
 * the return, each with why. Both lines are always there, so a caller that misses one knows that nothing was judged.
 */
function printUndoJudgement(repository: string, earlier: string, running: string): void {
    const merged = readMergedPullRequests(repository, earlier);
    const kept: string[] = [];
    const blocking: string[] = [];
    const crossed = readCrossedMigrations(repository, earlier, running);
    for (const migration of crossed) {
        const obstacle = findObstacle(repository, migration, merged);
        (obstacle === undefined ? kept : blocking).push(
            `\`${migration.name}\`${obstacle === undefined ? '' : ` (${obstacle})`}`
        );
    }
    for (const migration of readMigrationsAddedOnMain(repository, earlier)) {
        const obstacle = crossed.some(({ name }) => name === migration.name)
            ? undefined
            : findObstacle(repository, migration, merged, 'only-when-it-names-a-pull-request');
        if (obstacle !== undefined) {
            blocking.push(`\`${migration.name}\` (${obstacle})`);
        }
    }
    console.log(`kept=${kept.join(', ')}\nblocking=${blocking.join(', ')}`);
}

/**
 * A migration without a break suits every earlier build. One that names a pull request suits only the builds that hold it,
 * and an undo of more than one release may return to a build from before it.
 */
function findObstacle(
    repository: string,
    { name, revision, isChanged }: CrossedMigration,
    merged: ReadonlySet<number>,
    asked: 'always' | 'only-when-it-names-a-pull-request' = 'always'
): string | undefined {
    if (isChanged) {
        return 'its file changed after it was made';
    }
    const { breaks, worksSince } = judgeMigrationAt(repository, revision, name);
    const missing = worksSince.filter((pullRequest) => !merged.has(pullRequest));
    const isStated = worksSince.length > 0;
    if (breaks.length === 0 || (isStated ? missing.length === 0 : asked !== 'always')) {
        return undefined;
    }
    return [...breaks, ...missing.map((pullRequest) => `the build before is older than #${pullRequest}`)].join('; ');
}

function readCrossedMigrations(repository: string, earlier: string, running: string): readonly CrossedMigration[] {
    const args = ['diff', '--no-renames', '--name-status', '-z', earlier, running, '--', MIGRATIONS_DIRECTORY];
    const fields = readGit(repository, args).split('\0');
    return fields.flatMap((status, index) => {
        const name = index % 2 === 0 && status !== 'D' ? toMigrationName(fields[index + 1] ?? '') : undefined;
        return name === undefined ? [] : [{ name, revision: running, isChanged: status !== 'A' }];
    });
}

/**
 * After an undo the database still has migrations that the running commit does not know, and `main` may have removed their
 * files since. All that ever came to `main` are asked, also when they did not run yet.
 */
function readMigrationsAddedOnMain(repository: string, earlier: string): readonly CrossedMigration[] {
    const range = `${earlier}..origin/main`;
    const args = [
        'log',
        '--first-parent',
        '--no-renames',
        '--diff-filter=A',
        '--format=%H',
        '--name-only',
        range,
        '--',
        MIGRATIONS_DIRECTORY
    ];
    let revision = '';
    return readGit(repository, args).split('\n').flatMap((line) => {
        revision = /^[0-9a-f]{40,}$/u.test(line) ? line : revision;
        const name = toMigrationName(line);
        return name === undefined ? [] : [{ name, revision, isChanged: false }];
    });
}
