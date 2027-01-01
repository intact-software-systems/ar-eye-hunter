import { execFileSync } from 'node:child_process';

import { judgeMigration, type MigrationJudgement } from './judge-migration.ts';

export const MIGRATIONS_DIRECTORY = 'apps/api-v1/prisma/migrations';

const MIGRATION_FILE = new RegExp(`^${MIGRATIONS_DIRECTORY}/([^/]+)/migration\\.sql$`, 'u');

/** The folder of a migration, which is its name in the database, or undefined for another file. */
export function toMigrationName(file: string): string | undefined {
    return MIGRATION_FILE.exec(file)?.[1];
}

/** The names of the migrations that a revision holds, in the order in which they run. */
export function readMigrationNames(repositoryRoot: string, revision: string): readonly string[] {
    const args = ['ls-tree', '-r', '-z', '--name-only', revision, '--', MIGRATIONS_DIRECTORY];
    return readGit(repositoryRoot, args).split('\0').flatMap((file) => toMigrationName(file) ?? []).toSorted();
}

/** Judges a migration with those before it, as the repository holds them at a revision. */
export function judgeMigrationAt(repositoryRoot: string, revision: string, name: string): MigrationJudgement {
    const readSql = (migration: string) =>
        readGit(repositoryRoot, ['show', `${revision}:${MIGRATIONS_DIRECTORY}/${migration}/migration.sql`]);
    const earlier = readMigrationNames(repositoryRoot, revision).filter((migration) => migration < name);
    return judgeMigration(readSql(name), earlier.map(readSql));
}

/** The pull requests whose merge is on the line of `main` that ends at a revision. */
export function readMergedPullRequests(repositoryRoot: string, revision: string): ReadonlySet<number> {
    const subjects = readGit(repositoryRoot, ['log', '--first-parent', '--format=%s', '--end-of-options', revision])
        .split('\n');
    return new Set(subjects.flatMap((subject) => {
        const match = /\(#(\d+)\)$|^Merge pull request #(\d+) from /u.exec(subject);
        return match === null ? [] : [Number(match[1] ?? match[2])];
    }));
}

export function readGit(repositoryRoot: string, args: readonly string[]): string {
    return execFileSync('git', ['-C', repositoryRoot, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
