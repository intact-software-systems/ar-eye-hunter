import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { computeEdgeTrialFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/compute-edge-trial-figures.ts';
import type { EdgeTrialRun } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../../..');
const COMMAND = 'tests/playwright/alm/edge-reliable-rtc/room-bench/main.ts';
const ROOM = ['--pages', '4', '--seconds', '9', '--drain', '10', '--churn', '4000'];

/** A process makes one run, since the server is loaded once. */
async function runBench(directory: string, name: string, options: readonly string[]): Promise<EdgeTrialRun> {
    const out = join(directory, name);
    const input = ['--no-deprecation', '--import', 'tsx', COMMAND, ...ROOM, '--out', out, ...options];
    const { stdout } = await promisify(execFile)(process.execPath, input, { cwd: REPOSITORY_ROOT });
    return JSON.parse(await readFile(join(out, `${stdout.split(' ')[0]}.json`), 'utf8')) as EdgeTrialRun;
}

describe('the room bench', () => {
    let directory: string;
    let today: EdgeTrialRun;
    let repeated: EdgeTrialRun;
    let edge: EdgeTrialRun;

    beforeAll(async () => {
        directory = await mkdtemp(join(tmpdir(), 'room-bench-'));
        [today, repeated, edge] = await Promise.all([
            runBench(directory, 'today', []),
            runBench(directory, 'repeated', []),
            runBench(directory, 'edge', ['--arm', 'ends-only'])
        ]);
    }, 120_000);

    afterAll(async () => await rm(directory, { recursive: true, force: true }));

    it('gives the same run for the same seed', () => {
        // The input names the directory of each run.
        expect({ ...repeated, input: today.input }).toEqual(today);
    });

    it('delivers every message of either way once, while a page leaves and another joins', () => {
        for (const run of [today, edge]) {
            const figures = computeEdgeTrialFigures(run);
            expect(figures.pairs).toBeGreaterThan(20);
            expect(figures).toMatchObject({ missed: 0, duplicates: 0, falselyAcknowledged: 0, errors: [] });
            expect(run.participants).toHaveLength(5);
        }
    });

    it('counts each page\'s own frames: a message reaches a mesh of four once a page at least', () => {
        const { dataFramesPerMessage, ackFramesPerMessage } = computeEdgeTrialFigures(today);
        expect(dataFramesPerMessage).toBeGreaterThanOrEqual(2);
        expect(dataFramesPerMessage).toBeLessThan(9);
        expect(ackFramesPerMessage).toBeGreaterThanOrEqual(2);
    });
});
