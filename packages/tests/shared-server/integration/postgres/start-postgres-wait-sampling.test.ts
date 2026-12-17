import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { expect, it } from 'vitest';

import { startPostgresWaitSampling } from '../../../../../apps/rallar-black-box/scripts/postgres-observation/start-postgres-wait-sampling.ts';
import { computeRtcTransactions } from '../../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/transactions/compute-rtc-transactions.ts';

interface WaitSnapshot {
    readonly atEpochMs: number;
    readonly requestedAtEpochMs: number;
    readonly receivedAtEpochMs: number;
    readonly sessions: readonly {
        pid: number;
        waitEvent: string | null;
        queryStartEpochMs: number;
        stateChangeEpochMs: number;
    }[];
}

it.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')(
    'samples a waiting backend separately from its idle transaction blocker without exposing query text',
    async () => {
        const url = process.env.DATABASE_URL;
        if (!url) {
            throw new Error('PostgreSQL integration requires DATABASE_URL');
        }
        const storage = await mkdtemp(join(tmpdir(), 'postgres-waits-'));
        const path = join(storage, 'postgres-waits.jsonl');
        const sql = postgres(url, { max: 2 });
        try {
            const contender = await sql.reserve();
            const [backend] = await contender`select pg_backend_pid() as pid`;
            const sampler = await startPostgresWaitSampling(storage);
            try {
                await sql.begin(async (tx) => {
                    const [owner] = await tx`select pg_backend_pid() as pid`;
                    const [held] = await tx`
                        select pg_advisory_xact_lock(${owner.pid}), 'private-query',
                               (extract(epoch from statement_timestamp()) * 1000)::float8 as "startMs"
                    `;
                    // Stall this transaction's callback while the independent sampler continues.
                    await delay(200);
                    const waiting = contender`select pg_advisory_xact_lock(${owner.pid}), 'private-query'`.execute();
                    const readBlockedSample = async () => {
                        const lines = await readFile(path, 'utf8');
                        const samples: WaitSnapshot[] = lines.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
                        return samples.find((row) => row.sessions.some((session) => session.pid === backend.pid && session.waitEvent === 'advisory'));
                    };
                    await expect.poll(readBlockedSample).toMatchObject({
                        atEpochMs: expect.any(Number),
                        sessions: expect.arrayContaining([
                            expect.objectContaining({ pid: owner.pid, state: 'idle in transaction', transactionAgeMs: expect.any(Number) }),
                            expect.objectContaining({ pid: backend.pid, state: 'active', waitType: 'Lock' })
                        ])
                    });
                    const sample = await readBlockedSample();
                    assert.ok(sample);
                    const idle = sample.sessions.find((session) => session.pid === owner.pid);
                    const active = sample.sessions.find((session) => session.pid === backend.pid);
                    assert.ok(idle && active);
                    expect(sample.receivedAtEpochMs).toBeGreaterThanOrEqual(sample.requestedAtEpochMs);
                    expect(idle.queryStartEpochMs).toBe(held.startMs);
                    expect(idle.stateChangeEpochMs).toBeGreaterThanOrEqual(idle.queryStartEpochMs);
                    expect(active.queryStartEpochMs - idle.stateChangeEpochMs).toBeGreaterThan(170);
                    expect(active.stateChangeEpochMs).toBeGreaterThanOrEqual(active.queryStartEpochMs);
                    // pg_stat_activity is read after the sampler statement starts. The
                    // waiting backend may have become active during that small interval.
                    expect(sample.atEpochMs).toBeGreaterThanOrEqual(idle.stateChangeEpochMs);
                    return { waiting };
                }).then(({ waiting }) => waiting);
            }
            finally {
                contender.release();
                await sampler.stop();
            }
            const lines = await readFile(path, 'utf8');
            expect(lines).not.toContain('private-query');
        }
        finally {
            await sql.end();
            await rm(storage, { recursive: true, force: true });
        }
    }
);

it.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')(
    'attributes a delayed Bun response after PostgreSQL has returned to idle in transaction',
    async () => {
        const storage = await mkdtemp(join(tmpdir(), 'postgres-response-'));
        try {
            const sampler = await startPostgresWaitSampling(storage);
            try {
                await promisify(execFile)('bun', [
                    '--preload',
                    resolve('apps/rallar-black-box/scripts/postgres-observation/observe-postgres-pool.ts'),
                    resolve('packages/tests/shared-server/integration/postgres/test-support/run-delayed-postgres-response.ts')
                ], { env: { ...process.env, RALLAR_BLACK_BOX_POOL_DIR: storage }, timeout: 10_000 });
            }
            finally {
                await sampler.stop();
            }
            const pool = await readFile(join(storage, 'pool.jsonl'), 'utf8');
            const waits = await readFile(join(storage, 'postgres-waits.jsonl'), 'utf8');
            expect(pool + waits).not.toContain('private-query');
            const rows = pool.trim().split('\n').map((line) => JSON.parse(line));
            const report = computeRtcTransactions({
                pools: [rows],
                samples: waits.trim().split('\n').map((line) => JSON.parse(line)),
                negotiations: [],
                replicaByAgent: {}
            });
            const { statements, matches } = report.replicas[0].owners[0].scheduling;
            expect(statements).toBe(6);
            const delayed = matches.filter((match) => match.afterIdleMinMs > 100);
            expect(delayed).toHaveLength(1);
            const transactions = rows.filter((row) => row.kind === 'transaction');
            expect(delayed[0].releaseAtEpochMs).toBe(transactions[1].atEpochMs);
            expect(delayed[0].serverActiveMs).toBeGreaterThanOrEqual(60);
        }
        finally {
            await rm(storage, { recursive: true, force: true });
        }
    },
    15_000
);
