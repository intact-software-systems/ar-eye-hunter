import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { startRtcIntervention } from '../../../tests/playwright/rallar-black-box/start-rtc-intervention.ts';

afterEach(() => {
    vi.unstubAllEnvs();
});

const input = { runId: 'run', storage: '', timingPath: '', signal: new AbortController().signal };

it('does nothing with no opt-in and rejects a remote host or missing disposable identity before connecting', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://example.invalid:5432/postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', undefined);
    await (await startRtcIntervention(input)).stop();
    vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', 'lock');
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '123');
    await expect(startRtcIntervention(input)).rejects.toThrow('loopback');
    vi.stubEnv('DATABASE_URL', 'postgres://127.0.0.1:5432/postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', undefined);
    await expect(startRtcIntervention(input)).rejects.toThrow('identity');
});

function enqueue(atEpochMs: number, failed: boolean) {
    return JSON.stringify({
        type: 'rallar.timing',
        component: 'rtc-signaling-queue',
        operation: 'queued',
        traceId: 'trace',
        atEpochMs,
        durationMs: 0,
        status: failed ? 'error' : 'ok',
        details: { senderId: 'sender', msgId: 'message', publisherId: 'publisher', queueAgeMs: 0, expiresAtMs: 30000 }
    });
}

async function prepareExperiment(mode: string) {
    const url = process.env.DATABASE_URL;
    if (!url) {
        throw new Error('Missing disposable database');
    }
    const storage = await mkdtemp(join(tmpdir(), 'rtc-pressure-'));
    onTestFinished(() => rm(storage, { recursive: true, force: true }));
    const directory = join(storage, 'api-18160');
    await mkdir(directory, { recursive: true });
    const sql = postgres(url, { max: 1, connection: { statement_timeout: 500 } });
    onTestFinished(() => sql.end());
    vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', mode);
    const journal = join(directory, 'api-setup-timing.jsonl');
    const pressure = await startRtcIntervention({ ...input, storage, timingPath: journal });

    const reportPath = join(storage, 'rtc-write-pressure.json');
    return { storage, sql, pressure, journal, reportPath };
}

const postgresTest = it.skipIf(!process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID);

postgresTest('records a missed lock deadline and rejects the untreated trial', async () => {
    const { sql, pressure, journal, reportPath } = await prepareExperiment('lock');
    await sql.begin(async (tx) => {
        await tx`lock table public.resource_inbox in row exclusive mode nowait`;
        await writeFile(journal, enqueue(7, false) + '\n');
        await expect.poll(async () => {
            const [blocked] = await tx`
                select count(*)::int as count from pg_locks
                where relation = 'public.resource_inbox'::regclass and mode = 'ShareLock' and not granted
            `;
            return blocked.count;
        }).toBe(1);
        await expect(pressure.stop()).rejects.toMatchObject({ code: '55P03' });
    });
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(report).toEqual({
        mode: 'lock',
        status: 'lock-timeout',
        sqlState: '55P03',
        triggerAtEpochMs: 7,
        observedAtEpochMs: expect.any(Number),
        requestedAtEpochMs: expect.any(Number),
        failedAtEpochMs: expect.any(Number),
        waitMs: expect.any(Number)
    });
    expect(report.requestedAtEpochMs).toBeGreaterThanOrEqual(report.observedAtEpochMs);
    expect(report.failedAtEpochMs).toBeGreaterThanOrEqual(report.requestedAtEpochMs);
    expect(report.waitMs).toBeGreaterThanOrEqual(490);
});

postgresTest.each(['control', 'lock'])(
    'runs one bounded %s window from the first successful API enqueue on disposable PostgreSQL 17',
    async (mode) => {
        const { storage, sql, pressure, journal, reportPath } = await prepareExperiment(mode);
        try {
            await writeFile(journal, [enqueue(1, true), enqueue(2, false), enqueue(3, false), ''].join('\n'));
            await expect.poll(async () => {
                const [waiting] = await sql`
                    select count(*)::int as count from pg_stat_activity
                    where application_name = 'rtc-write-pressure' and wait_event = 'PgSleep'
                `;
                return waiting.count;
            }).toBe(1);
            await sql`select 1 from public.resource_inbox limit 1`;
            const writer = sql.begin(async (tx) => {
                await tx`lock table public.resource_inbox in row exclusive mode nowait`;
            });
            if (mode === 'lock') {
                await expect(writer).rejects.toMatchObject({ code: '55P03' });
            }
            else {
                await writer;
            }
        }
        finally {
            await pressure.stop();
        }
        await sql.begin(async (tx) => {
            await tx`lock table public.resource_inbox in row exclusive mode nowait`;
        });
        const report = JSON.parse(await readFile(reportPath, 'utf8'));
        expect(report).toMatchObject({ mode, status: 'completed', triggerAtEpochMs: 2 });
        expect(report.heldMs).toBeGreaterThanOrEqual(1900);
        expect(report.releasedAtEpochMs).toBeGreaterThanOrEqual(report.beforeReleaseAtEpochMs);
        vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '1');
        await expect(startRtcIntervention({ ...input, storage })).rejects.toThrow('identity');
    },
    10_000
);

it('requires an isolated dispatch control for the browser group read replay', async () => {
    vi.stubEnv('RALLAR_BLACK_BOX_GROUP_READ_REPLAY', '1');
    vi.stubEnv('RALLAR_BLACK_BOX_SCHEDULING_DELAY', 'sustained');
    await expect(startRtcIntervention(input)).rejects.toThrow('dispatch-control');
});

postgresTest('arms browser replay on the first successful enqueue only', async () => {
    vi.stubEnv('RALLAR_BLACK_BOX_GROUP_READ_REPLAY', '1');
    vi.stubEnv('RALLAR_BLACK_BOX_SCHEDULING_DELAY', 'dispatch-control');
    vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', undefined);
    const storage = await mkdtemp(join(tmpdir(), 'rtc-reads-'));
    onTestFinished(() => rm(storage, { recursive: true, force: true }));
    const timingPath = join(storage, 'timing');
    const intervention = await startRtcIntervention({ ...input, storage, timingPath });
    try {
        await writeFile(timingPath, [enqueue(1, true), enqueue(2, false), enqueue(3, false), ''].join('\n'));
        await expect.poll(async () => readFile(join(storage, 'group-replay-start'), 'utf8').catch(() => null)).toBe('2');
    }
    finally {
        await intervention.stop();
    }
});
