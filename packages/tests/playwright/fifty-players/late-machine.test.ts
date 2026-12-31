import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { MachineRun } from '../../../../tests/playwright/fifty-players/machine-run.ts';

const RUN_FIFTY_PLAYERS = path.resolve(__dirname, '../../../../tests/playwright/fifty-players/run-fifty-players.ts');

let workingDirectory: string;

beforeEach(() => {
    workingDirectory = mkdtempSync(path.join(tmpdir(), 'fifty-players-late-'));
});

afterEach(() => {
    rmSync(workingDirectory, { recursive: true, force: true });
});

describe('a machine that begins after the start', () => {
    it('writes that it did not play, without the servers and browsers that this folder lacks', () => {
        const words = ['--players', '8', '--machine', '1/2', '--start-at', '2026-01-01T00:00:00Z'];
        const { status, stderr } = spawnSync(process.execPath, [RUN_FIFTY_PLAYERS, ...words], {
            cwd: workingDirectory,
            env: { PATH: process.env.PATH, PLAYWRIGHT_BROWSERS_PATH: workingDirectory },
            encoding: 'utf8'
        });
        expect(status, stderr).toBe(0);
        const file = path.join(workingDirectory, 'tmp/perf/fifty-players/machine-1-of-2.json');
        const { rooms }: MachineRun = JSON.parse(readFileSync(file, 'utf8'));
        expect(rooms.map(({ inPlay, pages, failure }) => ({ inPlay, pages, failure }))).toEqual(
            Array.from({ length: 2 }, () => ({
                inPlay: null,
                pages: [],
                failure: 'the machine was ready only after the start, so it did not play'
            }))
        );
    });
});
