import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

const dprintEntry = createRequire(import.meta.url).resolve('dprint/bin.cjs');

// dprint reads `*` and `?` as patterns and `\` as a separator, and stdin separates files by line. Git's
// output decoded as UTF-8 holds U+FFFD where a name is not UTF-8, so that name no longer names its file.
const nameDprintCannotBeGiven = /[*?\\\r\n\uFFFD]/u;

/**
 * Runs the installed dprint in a directory on exactly these files below it. The paths are absolute, because
 * dprint reads a leading `!` as an exclusion. Throws on a name it would skip or read as other files.
 */
export function runDprintOnFiles(directory, command, files) {
    const refused = files.filter((file) => nameDprintCannotBeGiven.test(file));
    if (refused.length > 0) {
        throw new Error(
            `dprint cannot be given these file names. Rename them:\n${
                refused.map((file) => `  ${JSON.stringify(file)}`).join('\n')
            }`
        );
    }
    return spawnSync(
        process.execPath,
        [dprintEntry, ...command, '--allow-no-files', '--no-gitignore', '--stdin-files'],
        {
            cwd: directory,
            encoding: 'utf8',
            input: `${files.map((file) => path.join(directory, file)).join('\n')}\n`,
            maxBuffer: commandOutputMaxBuffer
        }
    );
}
