import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

const dprintEntry = createRequire(import.meta.url).resolve('dprint/bin.cjs');

/** Runs the installed dprint on exactly these files, named on stdin so that no path is read as a pattern. */
export function runDprintOnFiles(repoRoot, command, files) {
    return spawnSync(
        process.execPath,
        [dprintEntry, ...command, '--allow-no-files', '--stdin-files'],
        { cwd: repoRoot, encoding: 'utf8', input: `${files.join('\n')}\n`, maxBuffer: commandOutputMaxBuffer }
    );
}
