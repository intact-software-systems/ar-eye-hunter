import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { replayPage } from './replay-page.ts';

/** One page that the room bench recorded, replayed in Chromium. `README.md` has the commands. */
const { values } = parseArgs({
    options: {
        /** The folder that the bench's `--record` wrote to, and the page: `p5`. */
        recording: { type: 'string' },
        page: { type: 'string' },
        out: { type: 'string' },
        /** Seconds after the last message, in which the page may still confirm. */
        drain: { type: 'string', default: '10' },
        /** Seconds after the page opened; left out, the whole recording is played. */
        stop: { type: 'string', default: 'Infinity' },
        /** `on` or `off`: way EB with the product's limit, fed with EB's recording. */
        'joining-counts-held': { type: 'string', default: 'off' },
        /** The browser's program; left out, the one that Playwright installed. */
        chromium: { type: 'string' }
    }
});
const { recording, page, out } = values;
if (recording === undefined || page === undefined || out === undefined) {
    throw new Error('Needs --recording <folder> --page <p5> --out <file.json>');
}

const replay = await replayPage({
    folder: resolve(recording),
    name: page,
    drainMs: Number(values.drain) * 1_000,
    stopMs: Number(values.stop) * 1_000,
    joiningCountsHeld: values['joining-counts-held'] === 'on',
    chromiumPath: values.chromium
});
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(replay));
console.log(out, JSON.stringify({ errors: replay.errors, odd: replay.odd, consoleLines: replay.consoleLines }));
// Timers of the recording that lie after the end would hold the process.
process.exit(0);
