import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeWholeFile } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/write-whole-file.ts';

let directory: string;
beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'whole-file-'));
});
afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
});

describe('a result file', () => {
    it('is there only once it is whole', async () => {
        const writing = writeWholeFile(join(directory, 'run.json'), 'x'.repeat(20_000_000));
        let whileWriting = readdirSync(directory);
        for (let look = 0; whileWriting.length === 0 && look < 1_000; look += 1) {
            await new Promise((resolve) => setImmediate(resolve));
            whileWriting = readdirSync(directory);
        }
        await writing;

        expect(whileWriting).toEqual(['run.json.part']);
        expect(readdirSync(directory)).toEqual(['run.json']);
        expect(readFileSync(join(directory, 'run.json')).length).toBe(20_000_000);
    });
});
