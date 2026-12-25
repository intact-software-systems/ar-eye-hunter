import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { writeAlmSevereSummary } from '../../../../../scripts/alm-severe-environment/write-alm-severe-summary.ts';
import { toRunFile } from './alm-severe-summary-file-fixture.ts';

let directory: string;

beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'alm-severe-summary-'));
});

afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
});

async function writeRun(runId: string, commit: string): Promise<string> {
    const filePath = path.join(directory, `${runId}.json`);
    const build = { commit, mainCommit: 'main-a', hasUncommittedChanges: false };
    await writeFile(filePath, JSON.stringify(toRunFile({ runId, change: { build } })));
    return filePath;
}

it('writes both files of the runs given, from two starts of the workflow on one commit too', async () => {
    const files = [await writeRun('run-1', 'commit-a'), await writeRun('run-2', 'commit-a')];
    const output = path.join(directory, 'summary');

    expect(await writeAlmSevereSummary(['--output-dir', output, '--asked', 'poor/ws=2', '--asked', 'good/rtc=1', ...files]))
        .toEqual(Either.ofRight([path.join(output, 'summary.json'), path.join(output, 'summary.md')]));
    const { joined, cells } = JSON.parse(await readFile(path.join(output, 'summary.json'), 'utf8'));
    expect(joined.commit).toBe('commit-a');
    expect(cells.map(({ runs }: { readonly runs: { readonly asked: number; readonly withoutFile: number; }; }) => [
        runs.asked,
        runs.withoutFile
    ])).toEqual([[2, 0], [1, 1]]);
    expect(await readFile(path.join(output, 'summary.md'), 'utf8')).toContain('| Phase | Messages | Measure | ws |');
});

it('writes nothing for runs of two commits', async () => {
    const files = [await writeRun('run-1', 'commit-a'), await writeRun('run-2', 'commit-b')];
    const output = path.join(directory, 'summary');
    const { left } = await writeAlmSevereSummary(['--output-dir', output, '--asked', 'poor/ws=2', ...files]);

    expect(left).toEqual([expect.stringContaining('another branch commit')]);
    await expect(readFile(path.join(output, 'summary.md'))).rejects.toThrow('ENOENT');
});

it('names a path that cannot be read, a word it does not know, and how it is used', async () => {
    const output = path.join(directory, 'summary');
    const absent = path.join(directory, 'absent.json');

    expect((await writeAlmSevereSummary(['--output-dir', output, '--asked', 'poor/ws=1', absent])).left)
        .toEqual([expect.stringContaining(`${absent} cannot be read`)]);
    expect((await writeAlmSevereSummary(['--output-dir', output, '--asked', 'windy/ws=1', '--sied', 'x'])).left).toEqual([
        expect.stringContaining('--asked windy/ws=1 is not accepted'),
        '--sied is no option',
        expect.stringContaining('usage:')
    ]);
    expect((await writeAlmSevereSummary(['--asked', 'poor/ws=1'])).left?.[0]).toBe('--output-dir names no directory');
});
