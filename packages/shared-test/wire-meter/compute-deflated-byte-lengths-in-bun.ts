import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

import type { DeflatedByteLengths, DeflateStreamInput } from './compute-deflated-byte-lengths.ts';

const COMMAND = path.join(import.meta.dirname, 'run-compute-deflated-byte-lengths.ts');
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

/**
 * What the server puts on the wire. API-v1 compresses with Bun's zlib, which left up to 22% more than Node's on the same
 * frames, so the same calculation runs in a Bun process. The texts reach it over stdin and never a disk.
 */
export async function computeDeflatedByteLengthsInBun(input: DeflateStreamInput): Promise<DeflatedByteLengths> {
    const running = promisify(execFile)('bun', ['run', COMMAND], { maxBuffer: MAX_OUTPUT_BYTES });
    // A bun that ends before it read everything breaks the pipe. Its exit code and stderr say why, so they are the failure.
    running.child.stdin!.on('error', () => undefined).end(JSON.stringify(input));
    return JSON.parse((await running).stdout) as DeflatedByteLengths;
}
