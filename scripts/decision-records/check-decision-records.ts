import { parseArgs } from 'node:util';

import { readRepositoryRoot } from '../repository-changes/read-git-changes.mjs';
import {
    readDecisionRecordChange,
    type ChangedIndexLine,
    type DecisionRecordChange
} from './read-decision-record-change.ts';
import { validateDecisionRecordChange, type DecisionRecordIssue } from './validate-decision-record-change.ts';
import { validateMove, writeOwnDecisionFiles } from './write-own-decision-files.ts';

const issueCodesTheMoveSettles: readonly DecisionRecordIssue['code'][] = [
    'entry-without-own-file',
    'entry-without-title',
    'index-line'
];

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
            moveNewEntries(repoRoot, change);
            return;
        }
        const issues = validateDecisionRecordChange(change);
        if (issues.length === 0) {
            const joined = change.conflictsWithBase ? `; in conflict with ${values.base}` : '';
            console.log(`Decision record: ${change.newEntries.length} new entries, every id once${joined}.`);
            return;
        }
        // One stream and the summary last: the Governance Gate keeps only the end of a failing phase's output.
        const movable = issues.some(({ code }) => issueCodesTheMoveSettles.includes(code));
        printFailure(issues.map(({ message }) => message), [
            `FAIL: decision record: ${issues.length} issues. docs/decisions/README.md, "The rule".`,
            ...(movable
                ? ['New entries are moved to their own files with:', '  npm run check:decision-records -- --move']
                : [])
        ]);
    }
    catch (error) {
        console.error(`FAIL: decision record: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
    }
}

function moveNewEntries(repoRoot: string, change: DecisionRecordChange): void {
    const obstacles = validateMove(repoRoot, change);
    if (obstacles.length > 0) {
        printFailure(obstacles, ['FAIL: decision record: nothing was moved.']);
        return;
    }
    const written = writeOwnDecisionFiles(repoRoot, change);
    if (written.length === 0) {
        console.log('Decision record: nothing to move.');
        return;
    }
    console.log([
        'Decision record: wrote',
        ...written.map((file) => `  ${file}`),
        ...toIndexLineReport(change.changedIndexLines),
        'Now format and commit these files; the check reads commits.'
    ].join('\n'));
}

function printFailure(messages: readonly string[], summary: readonly string[]): void {
    console.error([...messages.map((message) => `  ${message}`), ...summary].join('\n'));
    process.exitCode = 1;
}

function toIndexLineReport(changedIndexLines: readonly ChangedIndexLine[]): readonly string[] {
    return changedIndexLines.length === 0
        ? []
        : [
            'The index is closed, so these edits of it are undone. Check that each entry itself says it:',
            ...changedIndexLines.map(({ line }) => `  ${line}`)
        ];
}
