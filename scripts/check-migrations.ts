import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { judgeMigration, WORKS_SINCE_FORM } from './hosted-rallar/controller/migration-judge/judge-migration.ts';
import {
    MIGRATIONS_DIRECTORY,
    readGit,
    readMergedPullRequests,
    readMigrationNames,
    toMigrationName
} from './hosted-rallar/controller/migration-judge/read-migrations.ts';
import { readChangedPaths, readMergeBase, readRepositoryRoot } from './repository-changes/read-git-changes.mjs';

interface CheckedMigration {
    readonly name: string;
    readonly issues: readonly string[];
    /** What the named pull requests are to make harmless, for the reviewer. */
    readonly statedBreaks: readonly string[];
    readonly worksSince: readonly number[];
}

runMigrationCheck(process.argv.slice(2));

function runMigrationCheck(args: readonly string[]): void {
    try {
        const { values } = parseArgs({
            args: [...args],
            options: { base: { type: 'string', default: 'origin/main' } }
        });
        printCheckedMigrations(readCheckedMigrations(readRepositoryRoot(process.cwd()), values.base));
    }
    catch (error) {
        console.error(`FAIL: migrations: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}

interface MigrationsOnBase {
    readonly base: string;
    readonly names: readonly string[];
    readonly mergedPullRequests: ReadonlySet<number>;
}

/**
 * Reads the files as they are now, committed or not. Migrations that are on the base as they are here are history, and one
 * that is gone is no matter here: a revert removes it, and the undo still asks for what it did.
 */
function readCheckedMigrations(repositoryRoot: string, base: string): readonly CheckedMigration[] {
    const onBase: MigrationsOnBase = {
        base,
        names: readMigrationNames(repositoryRoot, base),
        mergedPullRequests: readMergedPullRequests(repositoryRoot, base)
    };
    return readChangedPaths(repositoryRoot, readMergeBase(repositoryRoot, base, 'HEAD')).flatMap((change) => {
        const name = toMigrationName(change.path);
        if (name === undefined || change.status === 'D') {
            return [];
        }
        const sqlOnMain = readLastSqlOnMain(repositoryRoot, base, change.path);
        const issue = sqlOnMain === undefined
            ? findIssueOfPlace(name, change, onBase.names.at(-1) ?? '')
            : findIssueOfChange(sqlOnMain, readFileSync(path.join(repositoryRoot, change.path), 'utf8'));
        if (issue !== undefined) {
            return [{ name, issues: [issue], statedBreaks: [], worksSince: [] }];
        }
        return onBase.names.includes(name) ? [] : [checkNewMigration(repositoryRoot, name, onBase)];
    });
}

/** What the migration held when it was last on the base, also when a revert removed it since. Undefined when it never was there. */
function readLastSqlOnMain(repositoryRoot: string, base: string, file: string): string | undefined {
    const args = ['log', '-1', '--first-parent', '--no-renames', '--diff-filter=AM', '--format=%H', base, '--', file];
    const commit = readGit(repositoryRoot, args).trim();
    return commit === '' ? undefined : readGit(repositoryRoot, ['show', `${commit}:${file}`]);
}

function findIssueOfChange(sqlOnMain: string, sql: string): string | undefined {
    return sql === sqlOnMain
        ? undefined
        : 'was on main with other SQL; databases that ran it will not see the change; write a new migration';
}

function findIssueOfPlace(
    name: string,
    { status, oldPath }: { readonly status: string; readonly oldPath?: string; },
    newestName: string
): string | undefined {
    const oldName = status === 'R100' ? toMigrationName(oldPath ?? '') : undefined;
    if (oldName !== undefined) {
        return `is ${oldName} on main under another name, so databases that have it would run it again; keep the name`;
    }
    return name < newestName
        ? `sorts before ${newestName}, the newest on main; rename its folder to a later time`
        : undefined;
}

function checkNewMigration(
    repositoryRoot: string,
    name: string,
    { mergedPullRequests }: MigrationsOnBase
): CheckedMigration {
    const readSql = (file: string) => readFileSync(path.join(repositoryRoot, file), 'utf8');
    const { breaks, worksSince, misspelledReasons } = judgeMigration(
        readSql(`${MIGRATIONS_DIRECTORY}/${name}/migration.sql`),
        readEarlierFiles(repositoryRoot, name).map(readSql)
    );
    const unmerged = worksSince.filter((pullRequest) => !mergedPullRequests.has(pullRequest));
    const isStated = worksSince.length > 0;
    return {
        name,
        issues: [
            ...(isStated ? unmerged.map((pullRequest) => `names #${pullRequest}, which is not merged`) : breaks),
            ...misspelledReasons.map((reason) => `has a reason that is not in the right form: ${reason}`)
        ],
        statedBreaks: isStated ? breaks : [],
        worksSince
    };
}

function readEarlierFiles(repositoryRoot: string, name: string): readonly string[] {
    return readGit(repositoryRoot, [
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--deduplicate',
        '--',
        MIGRATIONS_DIRECTORY
    ])
        .split('\0')
        .filter((file) => (toMigrationName(file) ?? name) < name)
        .toSorted();
}

function printCheckedMigrations(migrations: readonly CheckedMigration[]): void {
    const stated = migrations.filter(({ statedBreaks }) => statedBreaks.length > 0);
    const lines = stated.flatMap(({ name, statedBreaks, worksSince }) => [
        `${name} says that every build since ${
            worksSince.map((pullRequest) => `#${pullRequest}`).join(', ')
        } works with it. Check that for:`,
        ...statedBreaks.map((text) => `  ${text}`)
    ]);
    const failing = migrations.filter(({ issues }) => issues.length > 0);
    if (failing.length === 0) {
        console.log(
            [...lines, `Migrations: ${migrations.length} new, each one keeps the way back to the build before.`].join(
                '\n'
            )
        );
        return;
    }
    // One stream and the summary last: the Governance Gate keeps only the end of a failing phase's output.
    lines.push(
        ...failing.flatMap(({ name, issues }) => [`${name}:`, ...issues.map((issue) => `  ${issue}`)]),
        `FAIL: migrations: ${failing.length} cannot go in like this.`,
        '  A required column needs a default.',
        '  Take something away one release after the last code that needs it, and name the pull request that removed that code.',
        '  If the change is harmless to every older build, name the oldest pull request you can vouch for.',
        '  Either is one line in the migration:',
        `  ${WORKS_SINCE_FORM}`,
        '  docs/rallar-alm-upgrade-rule.md, "A migration keeps the build before it working".'
    );
    console.error(lines.join('\n'));
    process.exitCode = 1;
}
