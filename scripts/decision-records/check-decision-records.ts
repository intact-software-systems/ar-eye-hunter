import { parseArgs } from 'node:util';

import { readRepositoryRoot } from '../repository-changes/read-git-changes.mjs';
import { readDecisionRecordChange, type ChangedIndexLine } from './read-decision-record-change.ts';
import { validateDecisionRecordChange } from './validate-decision-record-change.ts';
import { writeOwnDecisionFiles } from './write-own-decision-files.ts';

runDecisionRecordCheck(process.argv.slice(2));

function runDecisionRecordCheck(args: readonly string[]): void {
    try {
        const { values } = parseArgs({
            args: [...args],
            options: { base: { type: 'string', default: 'origin/main' }, move: { type: 'boolean', default: false } }
        });
        const repoRoot = readRepositoryRoot(process.cwd());
        const change = readDecisionRecordChange(repoRoot, values.base);
        if (values.move) {
            const written = writeOwnDecisionFiles(repoRoot, change);
            console.log(['Decision record: wrote', ...written.map((file) => `  ${file}`)].join('\n'));
            printRestoredIndexLines(change.changedIndexLines);
            return;
        }
        const issues = validateDecisionRecordChange(change);
        if (issues.length === 0) {
            const joined = change.conflictsWithBase ? `; in conflict with ${values.base}` : '';
            console.log(`Decision record: ${change.newEntries.length} new entries, every id once${joined}.`);
            return;
        }
        // One stream and the summary last: the Governance Gate keeps only the end of a failing phase's output.
        console.error([
            ...issues.map(({ message }) => `  ${message}`),
            `FAIL: decision record: ${issues.length} issues. docs/decisions/README.md, "The rule"; new entries are moved to their own files with:`,
            '  npm run check:decision-records -- --move'
        ].join('\n'));
        process.exitCode = 1;
    }
    catch (error) {
        console.error(`FAIL: decision record: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}

function printRestoredIndexLines(changedIndexLines: readonly ChangedIndexLine[]): void {
    const restored = changedIndexLines.filter(({ baseLine }) => baseLine !== undefined);
    if (restored.length > 0) {
        console.log('The index is closed, so these edits of it are undone. Check that each entry itself says it:');
        console.log(restored.map(({ line }) => `  ${line}`).join('\n'));
    }
}
