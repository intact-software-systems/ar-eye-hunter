import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')(
    'separates a queued query from a delayed response and explicit leases on one PostgreSQL connection',
    () => {
        const storage = mkdtempSync(join(tmpdir(), 'pool-probe-'));
        const directory = join(storage, 'api-18160');
        const isolated = process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID;
        const api = 'http://127.0.0.1:18160';
        const env = {
            ...process.env,
            RALLAR_BLACK_BOX_POOL_DIR: directory,
            ...(isolated && {
                PORT: '18160',
                VITE_RALLAR_API_BASE_URL: api,
                RALLAR_API_BASE_URL: api,
                RALLAR_BLACK_BOX_STORAGE_DIR: storage,
                RALLAR_BLACK_BOX_SIGNALING_SCHEDULE: 'waves',
                RALLAR_SQL_BACKEND: 'postgres',
                RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control'
            })
        };
        try {
            execFileSync('bun', [
                '--preload',
                resolve('apps/rallar-black-box/scripts/postgres-observation/observe-postgres-pool.ts'),
                resolve('packages/tests/shared-server/integration/postgres/test-support/run-pool-contention.ts')
            ], { env, timeout: 10_000, stdio: 'ignore' });
            const lines = readFileSync(join(directory, 'pool.jsonl'), 'utf8');
            expect(lines.length).toBeGreaterThan(0);
            expect(lines).not.toContain('private-query');
            const rows = lines.trim().split('\n').map((line) => JSON.parse(line));
            const queued = rows.filter((row) => row.kind === 'query' && row.waiting === 1 && row.leased === 1);
            expect(queued).toHaveLength(1);
            expect(queued[0].deferredMs).toBeGreaterThan(90);
            expect(queued[0].queryPreSendMs).toBeGreaterThanOrEqual(queued[0].deferredMs);
            if (isolated) {
                expect(queued[0].ahead).toEqual({ queries: 0, transactions: 0, reserves: 0, head: null });
                const fifth = rows.find((row) => row.kind === 'query' && row.waiting === 5);
                expect(fifth.ahead).toEqual({ queries: 1, transactions: 2, reserves: 1, head: 'transaction' });
                expect(queued[0].transactionPick).toBeNull();
                expect(fifth.transactionPick).toEqual({
                    connections: 1,
                    opening: 0,
                    leased: 1,
                    inflight: 0,
                    unavailable: 0,
                    typesPending: false
                });
                const follower = rows.find((row) => row.kind === 'query' && row.waiting === 2 && row.leased === 0);
                expect(follower.ahead.head).toBe('transaction');
                expect(follower.transactionPick).toEqual({
                    connections: 1,
                    opening: 0,
                    leased: 0,
                    inflight: 1,
                    unavailable: 0,
                    typesPending: false
                });
                expect(follower.assignmentMs).toBeGreaterThan(90);
                expect(queued[0].assignmentMs).toBeGreaterThan(90);
                expect(queued[0].assignmentMs).toBeLessThanOrEqual(queued[0].queryPreSendMs);
                const direct = rows.slice(0, rows.indexOf(queued[0])).find((row) => row.kind === 'query' && row.waiting === null && row.queryResponseMs >= 90);
                expect(direct.assignmentMs).toBeGreaterThanOrEqual(0);
                expect(direct.assignmentMs).toBeLessThanOrEqual(direct.queryPreSendMs);
                expect(direct.assignmentMs).toBeLessThan(90);
            }
            const contention = rows.slice(0, rows.findIndex((row) => row.kind === 'transaction' && row.outcome === 'rollback'));
            expect(contention.filter((row) => row.kind === 'query' && row.waiting === null && row.queryResponseMs >= 90)).toHaveLength(3);
            expect(rows.some((row) => row.kind === 'lease' && row.leaseKind === 'reserve' && row.waitedMs >= 90)).toBe(true);
            const transactions = rows.filter((row) => row.kind === 'transaction');
            expect(transactions).toHaveLength(isolated ? 5 : 4);
            const [snapshot, stalled, overlap, incomplete] = transactions;
            expect(overlap.statements).toMatchObject([
                { operation: 'begin' },
                { operation: 'unknown' },
                { operation: 'state-insert' },
                { operation: 'state-update' },
                { operation: 'plan-custom' },
                { operation: 'unknown' },
                { operation: 'plan-default' },
                { operation: 'commit' }
            ]);
            expect(overlap.statements[6].queuedMs).toBeLessThan(overlap.statements[5].completeMs);
            expect(overlap.statements[0].queuedMs).toBeGreaterThanOrEqual(0);
            expect(overlap.statements[7].completeMs).toBeLessThanOrEqual(overlap.heldMs);
            expect(incomplete.statements).toBeNull();
            expect(incomplete.queryCount).toBe(3);
            expect(snapshot.owner).toBe('snapshot');
            expect(snapshot.outcome).toBe('commit');
            expect(snapshot.backendPid).toBeGreaterThan(0);
            expect(snapshot.waitedMs).toBeGreaterThan(90);
            expect(snapshot.responseMs).toBeGreaterThan(90);
            expect(snapshot.heldMs).toBeGreaterThanOrEqual(snapshot.responseMs);
            expect(snapshot.queryCount).toBe(4);
            const slow = snapshot.statements[2];
            expect(slow.firstByteMs - slow.sentMs).toBeGreaterThan(90);
            expect(stalled.outcome).toBe('rollback');
            expect(stalled.backendPid).toBe(snapshot.backendPid);
            expect(stalled.waitedMs).toBeGreaterThan(180);
            expect(stalled.heldMs - stalled.responseMs).toBeGreaterThan(90);
            expect(stalled.queryCount).toBe(2);
            expect(stalled.statements[1].operation).toBe('rollback');
            expect(stalled.statements[1].queuedMs - stalled.statements[0].completeMs).toBeGreaterThan(90);
            expect(lines).not.toContain('run-pool-contention');
            expect(lines).not.toContain('runtime_state_store');
            expect(lines).not.toContain('plan_cache_mode');
        }
        finally {
            rmSync(storage, { recursive: true, force: true });
        }
    },
    15_000
);
