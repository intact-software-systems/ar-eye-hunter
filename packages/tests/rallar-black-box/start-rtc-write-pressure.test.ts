import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { startRtcWritePressure } from '../../../tests/playwright/rallar-black-box/start-rtc-write-pressure.ts';

afterEach(() => {
    vi.unstubAllEnvs();
});

const input = { storage: '', runId: 'r', signal: new AbortController().signal };

it('does nothing with no opt-in and rejects a remote host or missing disposable identity before connecting', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://example.invalid:5432/postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', undefined);
    await (await startRtcWritePressure(input)).stop();
    vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', 'lock');
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '123');
    await expect(startRtcWritePressure(input)).rejects.toThrow('loopback');
    vi.stubEnv('DATABASE_URL', 'postgres://127.0.0.1:5432/postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', undefined);
    await expect(startRtcWritePressure(input)).rejects.toThrow('identity');
});

function offer(atEpochMs: number, replayed: boolean) {
    return JSON.stringify({
        kind: 'rtc-diagnostic',
        status: 'diagnostic',
        agentId: 'controller-01',
        atEpochMs,
        value: {
            kind: 'diagnostic',
            topic: 'rallar.browser.rtc.signaling_diagnostics',
            payload: { replayed, data: { kind: 'signal-transport', signalType: 'Offer', disposition: 'submission' } }
        }
    });
}

it.skipIf(!process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID).each(['control', 'lock'])(
    'runs one bounded %s window from the first live offer on disposable PostgreSQL 17',
    async (mode) => {
        const url = process.env.DATABASE_URL;
        if (!url) {
            throw new Error('Missing disposable database');
        }
        const storage = await mkdtemp(join(tmpdir(), 'rtc-pressure-'));
        onTestFinished(() => rm(storage, { recursive: true, force: true }));
        const directory = join(storage, 'runs', input.runId);
        await mkdir(directory, { recursive: true });
        const sql = postgres(url, { max: 1, connection: { statement_timeout: 500 } });
        onTestFinished(() => sql.end());
        vi.stubEnv('RALLAR_BLACK_BOX_WRITE_PRESSURE', mode);
        const pressure = await startRtcWritePressure({ ...input, storage });
        try {
            await writeFile(join(directory, 'events.jsonl'), [offer(1, true), offer(2, false), offer(3, false), ''].join('\n'));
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
        const report = JSON.parse(await readFile(join(storage, 'rtc-write-pressure.json'), 'utf8'));
        expect(report).toMatchObject({ mode, triggerAtEpochMs: 2 });
        expect(report.heldMs).toBeGreaterThanOrEqual(1900);
        expect(report.releasedAtEpochMs).toBeGreaterThanOrEqual(report.beforeReleaseAtEpochMs);
        vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '1');
        await expect(startRtcWritePressure({ ...input, storage })).rejects.toThrow('identity');
    },
    10_000
);
