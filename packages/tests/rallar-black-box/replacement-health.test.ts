import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readReplacement } from '../../../tests/playwright/rallar-black-box/read-rtc-evidence.ts';

it('retains a replacement shutdown before the browser observes the close and excludes events outside the replacement lifetime', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'replacement-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const events = join(directory, 'events.jsonl');
    writeFileSync(events, '');
    writeFileSync(join(directory, 'restart.json'), JSON.stringify({ spawnAtEpochMs: 20 }));
    const input = { directory, events, runId: 'run', agents: [], browsers: [], firstCleanupAtEpochMs: 100, shutdownAtEpochMs: 10 };
    const register = { kind: 'register', status: 'started', leaseDurationMs: 30000, atEpochMs: 21 };
    const registered = { ...register, status: 'registered', atEpochMs: 22 };
    const shutdown = { kind: 'shutdown', source: 'delivery', reason: 'lease-deadline', atEpochMs: 99 };
    const file = join(directory, 'topology-health.jsonl');
    writeFileSync(file, [register, registered, shutdown].map((row) => JSON.stringify(row)).join('\n'));
    expect(await readReplacement(input)).toMatchObject({ registered: true, shutdown });
    expect(await readReplacement({ ...input, firstCleanupAtEpochMs: 99 })).toMatchObject({ registered: true, shutdown: null });
    writeFileSync(join(directory, 'restart.json'), JSON.stringify({ spawnAtEpochMs: 23 }));
    expect(await readReplacement(input)).toMatchObject({ registered: false });
});
