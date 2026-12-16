import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { expect, it } from 'vitest';

import { startPostgresWaitSampling } from '../../../../../apps/rallar-black-box/scripts/postgres-observation/start-postgres-wait-sampling.ts';

interface WaitSnapshot {
    readonly atEpochMs: number;
    readonly sessions: readonly { pid: number; waitEvent: string | null; }[];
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
                    await tx`select pg_advisory_xact_lock(${owner.pid})`;
                    const waiting = contender`select pg_advisory_xact_lock(${owner.pid}), 'private-query'`.execute();
                    await expect.poll(async () => {
                        const lines = await readFile(path, 'utf8');
                        const samples: WaitSnapshot[] = lines.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
                        return samples.find((row) => row.sessions.some((session) => session.pid === backend.pid && session.waitEvent === 'advisory'));
                    }).toMatchObject({
                        atEpochMs: expect.any(Number),
                        sessions: expect.arrayContaining([
                            expect.objectContaining({ pid: owner.pid, state: 'idle in transaction', transactionAgeMs: expect.any(Number) }),
                            expect.objectContaining({ pid: backend.pid, state: 'active', waitType: 'Lock' })
                        ])
                    });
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
