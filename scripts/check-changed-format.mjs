#!/usr/bin/env node

import { readChangedFormat } from './changed-format/read-changed-format.mjs';

runChangedFormatCheck(process.argv.slice(2));

function runChangedFormatCheck(args) {
    try {
        printChangedFormat(readChangedFormat(process.cwd(), readBase(args)));
    }
    catch (error) {
        console.error(`FAIL: changed-file formatting: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}

function readBase(args) {
    if (args.length === 0) {
        return 'origin/main';
    }
    if (args.length === 2 && args[0] === '--base') {
        return args[1];
    }
    throw new Error('usage: check-changed-format.mjs [--base <git ref>]');
}

function printChangedFormat({ changedCount, mustFix, alreadyUnformatted }) {
    if (alreadyUnformatted.length > 0) {
        console.log(`Already unformatted before this branch, so not failing (${alreadyUnformatted.length}):`);
        console.log(alreadyUnformatted.map((file) => `  ${file}`).join('\n'));
    }
    if (mustFix.length > 0) {
        console.error(
            `FAIL: changed-file formatting: ${mustFix.length} new or previously formatted files are not formatted. Fix them with:`
        );
        console.error(`  npx dprint fmt ${mustFix.map(toShellWord).join(' ')}`);
        process.exitCode = 1;
        return;
    }
    console.log(`Changed-file formatting: ${changedCount} changed files checked, none newly unformatted.`);
}

function toShellWord(file) {
    return /^[\w./@+-]+$/u.test(file) ? file : `'${file.replaceAll('\'', '\'\\\'\'')}'`;
}
