import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

it('refuses to observe an API process under an unknown mode', () => {
    const storage = mkdtempSync(join(tmpdir(), 'fleet-observation-'));
    onTestFinished(() => rmSync(storage, { recursive: true, force: true }));
    const result = spawnSync('bun', [
        '--no-env-file',
        '--preload=./apps/rallar-black-box/scripts/postgres-observation/observe-postgres-pool.ts',
        '--eval',
        'console.log("started")'
    ], {
        encoding: 'utf8',
        timeout: 8000,
        env: {
            ...process.env,
            PORT: '18160',
            RALLAR_API_BASE_URL: 'http://127.0.0.1:18160',
            VITE_RALLAR_API_BASE_URL: 'http://127.0.0.1:18160',
            RALLAR_BLACK_BOX_POOL_DIR: join(storage, 'api-18160'),
            RALLAR_BLACK_BOX_STORAGE_DIR: storage,
            RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'unknown',
            RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: 'waves',
            RALLAR_SQL_BACKEND: 'postgres'
        }
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Fleet observation requires dispatch-control');
    expect(result.stdout).not.toContain('started');
});
