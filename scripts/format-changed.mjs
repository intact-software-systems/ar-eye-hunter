#!/usr/bin/env node

import { readFormattableChanges } from './changed-format/read-formattable-changes.mjs';
import { runDprintOnFiles } from './changed-format/run-dprint.mjs';

const repoRoot = process.cwd();
const files = readFormattableChanges(repoRoot, 'HEAD').map((change) => change.path);

if (files.length === 0) {
    console.log('format:changed — no files changed.');
}
else {
    const result = runDprintOnFiles(repoRoot, ['fmt'], files);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.status ?? 1;
}
