#!/usr/bin/env node

import { parseArgs } from 'node:util';

import { readChangedFormat } from './changed-format/read-changed-format.mjs';
import { runDprintOnFiles } from './changed-format/run-dprint.mjs';
import { readRepositoryRoot } from './repository-changes/read-git-changes.mjs';

runChangedFormatCheck(process.argv.slice(2));

function runChangedFormatCheck(args) {
    try {
        const { values } = parseArgs({
            args,
            options: { base: { type: 'string', default: 'origin/main' }, fix: { type: 'boolean', default: false } }
        });
        const repoRoot = readRepositoryRoot(process.cwd());
        const changedFormat = readChangedFormat(repoRoot, values.base);
        if (values.fix) {
            writeFormattedFiles(repoRoot, changedFormat.mustFix);
            return;
        }
        printChangedFormat(changedFormat, `npm run check:changed-format -- ${[...args, '--fix'].join(' ')}`);
    }
    catch (error) {
        console.error(`FAIL: changed-file formatting: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}

function writeFormattedFiles(repoRoot, files) {
    const result = runDprintOnFiles(repoRoot, ['fmt'], files);
    if (result.status !== 0) {
        throw new Error(`dprint could not format the files.\n${result.error?.message ?? result.stderr}`);
    }
    console.log(`Changed-file formatting: formatted ${files.length} files.`);
}

function printChangedFormat({ changedCount, mustFix, alreadyUnformatted }, fixCommand) {
    const lines = [];
    if (alreadyUnformatted.length > 0) {
        lines.push(`Already unformatted before this branch, so not failing (${alreadyUnformatted.length}):`);
        lines.push(...alreadyUnformatted.map((file) => `  ${file}`));
    }
    if (mustFix.length === 0) {
        lines.push(`Changed-file formatting: ${changedCount} changed files checked, none newly unformatted.`);
        console.log(lines.join('\n'));
        return;
    }
    // One stream and the summary last: the Governance Gate keeps only the end of a failing phase's output.
    lines.push('Not formatted:', ...mustFix.map((file) => `  ${file}`));
    lines.push(
        `FAIL: changed-file formatting: ${mustFix.length} new or previously formatted files are not formatted. Fix them with:`,
        `  ${fixCommand}`
    );
    console.error(lines.join('\n'));
    process.exitCode = 1;
}
