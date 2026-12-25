import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { computeDeflatedByteLengthsInBun } from '@shared-test/wire-meter/compute-deflated-byte-lengths-in-bun.ts';

const LARGE_TEXT = 'a'.repeat(20 * 1024 * 1024);
const directories: string[] = [];

afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

/** The first `bun` on the path is a command that ends without reading what it is given. */
async function installFailingBun(): Promise<void> {
    const directory = await mkdtemp(path.join(tmpdir(), 'failing-bun-'));
    directories.push(directory);
    await writeFile(path.join(directory, 'bun'), '#!/bin/sh\necho "no memory left" >&2\nexit 3\n', { mode: 0o755 });
    vi.stubEnv('PATH', directory);
}

it('fails with the exit code and the error text of a bun that ends before it read a large input', async () => {
    await installFailingBun();

    await expect(computeDeflatedByteLengthsInBun({ texts: [LARGE_TEXT], compressesFromCharacters: 0 }))
        .rejects.toMatchObject({ code: 3, stderr: 'no memory left\n' });
});
