import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

it.each(['shutdown', 'no-hold', 'no-health', 'replay', 'rejected', 'failed', 'other-replica'])(
    'runs one fresh process only after an autonomous replica C health shutdown following the hold (%s)',
    (scenario) => {
        const storage = mkdtempSync(join(tmpdir(), 'test-api-recovery-'));
        onTestFinished(() => rmSync(storage, { recursive: true, force: true }));
        const port = scenario === 'other-replica' ? '18160' : '18162';
        const directory = join(storage, 'api-' + port);
        const replacement = join(storage, 'restart', 'api-' + port);
        const fixture = join(storage, 'api.ts');
        writeFileSync(
            fixture,
            `
            import { writeFileSync } from 'node:fs';
            import { join } from 'node:path';
            const env = process.env;
            const directory = env.RALLAR_BLACK_BOX_POOL_DIR!;
            if (directory !== join(env.RALLAR_BLACK_BOX_STORAGE_DIR!, 'api-' + env.PORT)) process.exit(31);
            if (directory !== ${JSON.stringify(directory)} && env.RALLAR_BLACK_BOX_RESTART_C) process.exit(32);
            const atEpochMs = Date.now();
            if (env.SCENARIO !== 'no-hold') {
                writeFileSync(join(directory, 'renewal-hold.json'), JSON.stringify({ atEpochMs, leaseDurationMs: 30000 }));
            }
            if (env.SCENARIO !== 'no-health') {
                writeFileSync(join(directory, 'topology-health.jsonl'), JSON.stringify({
                    kind: 'shutdown', atEpochMs,
                    source: env.SCENARIO === 'replay' ? 'replay' : 'delivery',
                    reason: env.SCENARIO === 'replay' ? 'consumer-lease-lost' :
                        env.SCENARIO === 'rejected' ? 'renewal-rejected' : 'lease-deadline'
                }) + '\\n');
            }
            if (env.SCENARIO === 'failed') process.exit(23);
        `
        );
        const result = spawnSync(process.execPath, [
            '--import',
            'tsx',
            'apps/rallar-black-box/scripts/run-full-stack-api-with-timing.ts',
            directory,
            '--',
            process.execPath,
            '--import',
            'tsx',
            fixture
        ], {
            env: {
                ...process.env,
                SCENARIO: scenario,
                PORT: port,
                RALLAR_BLACK_BOX_RESTART_C: 'true',
                RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control',
                RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'true',
                VITE_RALLAR_API_BASE_URL_C: 'http://127.0.0.1:18162',
                RALLAR_API_BASE_URL: 'http://127.0.0.1:' + port,
                RALLAR_BLACK_BOX_POOL_DIR: directory,
                RALLAR_BLACK_BOX_STORAGE_DIR: storage,
                RALLAR_TIMING_LOGS: 'true',
                RALLAR_APP_INBOX_PHASE_TIMING: 'true'
            },
            timeout: 8000
        });
        expect(result.status).toBe(scenario === 'failed' ? 23 : 0);
        expect(existsSync(replacement)).toBe(scenario === 'shutdown');
        if (scenario === 'shutdown') {
            const restart = JSON.parse(readFileSync(join(replacement, 'restart.json'), 'utf8'));
            expect(restart.spawnAtEpochMs).toBeGreaterThanOrEqual(restart.previousCloseAtEpochMs);
            for (const path of [directory, replacement]) {
                expect(JSON.parse(readFileSync(join(path, 'api-setup-timing-summary.json'), 'utf8'))).toMatchObject({
                    childExitCode: 0,
                    cleanup: 'reaped',
                    requestedSignal: null
                });
            }
            expect(existsSync(join(storage, 'restart', 'restart'))).toBe(false);
        }
    }
);
