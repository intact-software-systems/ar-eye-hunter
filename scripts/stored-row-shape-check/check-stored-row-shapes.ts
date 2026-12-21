#!/usr/bin/env node
import process from 'node:process';

import type { StoredRowShapeFindings } from './compute-stored-row-shape-findings.ts';
import { readStoredRowShapeFindings } from './read-stored-row-shape-findings.ts';

process.exitCode = checkStoredRowShapes(process.argv.slice(2), process.cwd());

/** `<base> <head>`: the exit status of the check of the range from their merge base to the head. */
function checkStoredRowShapes(args: readonly string[], repoRoot: string): number {
    const [base, head] = args;
    if (args.length !== 2 || base === undefined || head === undefined) {
        console.error('usage: check-stored-row-shapes.ts <base> <head>');
        return 1;
    }
    try {
        const findings = readStoredRowShapeFindings(repoRoot, base, head);
        printFindings(findings);
        return findings.failures.length === 0 ? 0 : 1;
    }
    catch (error) {
        console.error(`FAIL: stored-row shapes: ${error instanceof Error ? error.message : String(error)}`);
        return 1;
    }
}

function printFindings(findings: StoredRowShapeFindings): void {
    for (const pass of findings.passes) {
        console.log(pass);
    }
    for (const failure of findings.failures) {
        console.error(`FAIL: ${failure}`);
    }
    const count = findings.failures.length;
    console.log(
        count === 0 ? 'PASS: stored-row shapes' : `FAIL: stored-row shapes (${count} finding${count === 1 ? '' : 's'})`
    );
}
