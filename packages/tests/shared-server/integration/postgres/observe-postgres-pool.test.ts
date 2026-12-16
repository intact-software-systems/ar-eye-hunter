import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')(
    'separates a queued query from a delayed response and explicit leases on one PostgreSQL connection',
    () => {
        const directory = mkdtempSync(join(tmpdir(), 'pool-probe-'));
        try {
            execFileSync('bun', [
                '--preload',
                resolve('apps/rallar-black-box/scripts/observe-postgres-pool.ts'),
                resolve('packages/tests/shared-server/integration/postgres/test-support/run-pool-contention.ts')
            ], { env: { ...process.env, RALLAR_BLACK_BOX_POOL_DIR: directory }, timeout: 10_000, stdio: 'ignore' });
            const lines = readFileSync(join(directory, 'pool.jsonl'), 'utf8');
            expect(lines.length).toBeGreaterThan(0);
            expect(lines).not.toContain('private-query');
            const rows = lines.trim().split('\n').map((line) => JSON.parse(line));
            const queued = rows.filter((row) => row.kind === 'query' && row.waiting === 1 && row.leased === 1);
            expect(queued).toHaveLength(1);
            expect(queued[0].deferredMs).toBeGreaterThan(90);
            expect(queued[0].queryPreSendMs).toBeGreaterThanOrEqual(queued[0].deferredMs);
            expect(rows.filter((row) => row.kind === 'query' && row.waiting === null && row.queryResponseMs >= 90)).toHaveLength(2);
            expect(rows.some((row) => row.kind === 'lease' && row.leaseKind === 'reserve' && row.waitedMs >= 90)).toBe(true);
            expect(rows.some((row) => row.kind === 'lease' && row.leaseKind === 'transaction')).toBe(true);
        }
        finally {
            rmSync(directory, { recursive: true, force: true });
        }
    },
    15_000
);
