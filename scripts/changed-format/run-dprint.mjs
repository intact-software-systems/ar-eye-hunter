import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

const dprintEntry = createRequire(import.meta.url).resolve('dprint/bin.cjs');

/** Runs the installed dprint on exactly these files, named on stdin so that no path is read as a pattern. */
export function runDprintOnFiles(repoRoot, command, files) {
    return runDprint(repoRoot, [...command, '--allow-no-files', '--stdin-files'], `${files.join('\n')}\n`);
}

/** Runs the installed dprint on one content as if it were the file at this path; prints the formatted content. */
export function runDprintOnContent(repoRoot, file, content) {
    return runDprint(repoRoot, ['fmt', '--stdin', file], content);
}

function runDprint(repoRoot, args, input) {
    return spawnSync(process.execPath, [dprintEntry, ...args], {
        cwd: repoRoot,
        encoding: 'utf8',
        input,
        maxBuffer: commandOutputMaxBuffer
    });
}
