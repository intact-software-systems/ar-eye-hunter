import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { judgeMigration, WORKS_SINCE_FORM } from '../hosted-rallar/controller/migration-judge/judge-migration.ts';
import {
    MIGRATIONS_DIRECTORY,
    readGit,
    readMergedPullRequests,
    toMigrationName
} from '../hosted-rallar/controller/migration-judge/read-migrations.ts';
import { readChangedPaths, readMergeBase, readRepositoryRoot } from '../repository-changes/read-git-changes.mjs';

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

/** Reads the files as they are now, committed or not. Migrations that did not change since the merge base are history. */
function readCheckedMigrations(repositoryRoot: string, base: string): readonly CheckedMigration[] {
    const merged = readMergedPullRequests(repositoryRoot, base);
    return readChangedPaths(repositoryRoot, readMergeBase(repositoryRoot, base, 'HEAD'))
        .filter(({ status, path: file }) => status !== 'D' && toMigrationName(file) !== undefined)
        .map(({ status, path: file }) => checkMigration({ repositoryRoot, file, isOnMain: status === 'M', merged }));
}

interface MigrationToCheck {
    readonly repositoryRoot: string;
    readonly file: string;
    readonly isOnMain: boolean;
    readonly merged: ReadonlySet<number>;
}

function checkMigration({ repositoryRoot, file, isOnMain, merged }: MigrationToCheck): CheckedMigration {
    const name = toMigrationName(file)!;
    if (isOnMain) {
        const issue = 'is on main, so databases have it already and do not see the change; write a new migration';
        return { name, issues: [issue], statedBreaks: [], worksSince: [] };
    }
    const readSql = (migrationFile: string) => readFileSync(path.join(repositoryRoot, migrationFile), 'utf8');
    const { breaks, worksSince } = judgeMigration(readSql(file), readEarlierFiles(repositoryRoot, name).map(readSql));
    const unmerged = worksSince.filter((pullRequest) => !merged.has(pullRequest));
    const isStated = worksSince.length > 0;
    return {
        name,
        issues: isStated ? unmerged.map((pullRequest) => `names #${pullRequest}, which is not merged`) : breaks,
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
        `FAIL: migrations: ${failing.length} would take away the way back to the build before.`,
        '  Add the new form now, and take the old one away one release after the last code that needs it.',
        '  When no build before needs the old form any more, say so in the migration:',
        `  ${WORKS_SINCE_FORM}`,
        '  docs/rallar-alm-upgrade-rule.md, "A migration keeps the build before it working".'
    );
    console.error(lines.join('\n'));
    process.exitCode = 1;
}
