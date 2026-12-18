import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

function runPreload(mode: string, port: number, late = false) {
    const storage = mkdtempSync(join(tmpdir(), 'scheduling-'));
    onTestFinished(() => rmSync(storage, { recursive: true, force: true }));
    const directory = join(storage, 'api-' + port);
    const result = spawnSync('bun', [
        '--no-env-file',
        '--preload=./apps/rallar-black-box/scripts/postgres-observation/observe-postgres-pool.ts',
        'packages/tests/shared-server/integration/postgres/test-support/run-rtc-scheduling-delay.ts',
        ...(late ? ['--late'] : [])
    ], {
        encoding: 'utf8',
        timeout: 8000,
        env: {
            ...process.env,
            PORT: String(port),
            RALLAR_API_BASE_URL: 'http://127.0.0.1:' + port,
            VITE_RALLAR_API_BASE_URL: 'http://127.0.0.1:18160',
            RALLAR_BLACK_BOX_POOL_DIR: directory,
            RALLAR_BLACK_BOX_STORAGE_DIR: storage,
            RALLAR_BLACK_BOX_SCHEDULING_DELAY: mode,
            RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: 'waves',
            RALLAR_SQL_BACKEND: 'postgres'
        }
    });
    return { code: result.status, stdout: result.stdout, report: join(directory, 'rtc-scheduling-delay.json') };
}

it('refuses an unsupported scheduling treatment on replica A', () => {
    expect(runPreload('unknown', 18160).code).toBe(1);
});

const postgresTest = it.skipIf(!process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID);
postgresTest.each(['control', 'stall'])('runs %s only at the first successful enqueue on replica A', (mode) => {
    const { code, stdout, report } = runPreload(mode, 18160);
    expect(code).toBe(0);
    const events = stdout.trim().split('\n').map((line) => JSON.parse(line));
    expect(events).toHaveLength(4);
    const evidence = readFileSync(report, 'utf8');
    expect(evidence).not.toContain('private-trace');
    const window = JSON.parse(evidence);
    expect(window).toMatchObject({ mode, status: 'completed', triggerAtEpochMs: events[1].atEpochMs });
    expect(window.startedAtEpochMs - window.triggerAtEpochMs).toBeLessThanOrEqual(100);
    if (mode === 'stall') {
        expect(window.heldMs).toBeGreaterThanOrEqual(990);
        expect(events[3].elapsedMs).toBeGreaterThanOrEqual(990);
    }
    else {
        expect(window.heldMs).toBeLessThan(100);
        expect(events[3].elapsedMs).toBeLessThan(500);
    }
});

postgresTest('skips other replicas and refuses to retry an already late trigger', () => {
    for (const port of [18161, 18162]) {
        const replica = runPreload('stall', port);
        expect(replica.code).toBe(0);
        expect(existsSync(replica.report)).toBe(false);
    }
    const result = runPreload('stall', 18160, true);
    expect(result.code).toBe(0);
    expect(JSON.parse(readFileSync(result.report, 'utf8'))).toMatchObject({ status: 'late-trigger', heldMs: 0 });
});
