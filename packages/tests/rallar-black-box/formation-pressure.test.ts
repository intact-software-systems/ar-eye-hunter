import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyFormationPressure, readFormationPressure } from '../../../apps/rallar-black-box/scripts/postgres-observation/formation-pressure.ts';
import { openingReceiptAt } from '../../../tests/playwright/rallar-black-box/start-rtc-intervention.ts';

it('activates only from a live opening receipt in this convergence run', () => {
    const event = {
        agentId: 'agent',
        runId: 'run',
        atEpochMs: 7,
        status: 'event',
        value: {
            topic: 'rallar.browser.realtime.message',
            connection: 'convergenceRtc',
            payload: { data: { topic: 'black-box.convergence.opening', marker: 'same-room-positive-control' } }
        }
    };
    expect(openingReceiptAt(JSON.stringify(event), 'run')).toBe(7);
    expect(openingReceiptAt(JSON.stringify(event), 'other')).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify({ ...event, replayed: true }), 'run')).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify({ ...event, value: { ...event.value, connection: 'other' } }), 'run')).toBeUndefined();
});

it('requires exclusive dispatch control', () => {
    const settings = { RALLAR_BLACK_BOX_FORMATION_PRESSURE: '1', RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control' };
    expect(readFormationPressure({})).toBe(false);
    expect(readFormationPressure(settings)).toBe(true);
    for (const key of ['RETRY_REPLAY', 'ANSWER_DELAY', 'WRITE_PRESSURE', 'GROUP_READ_REPLAY', 'SCHEDULING_DELAY', 'FORMATION_PRESSURE']) {
        expect(() => readFormationPressure({ ...settings, ['RALLAR_BLACK_BOX_' + key]: 'bad' })).toThrow();
    }
});

it('starts on first closing GET per API and releases aborted responses on schedule', async ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'formation-'));
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(dir, { recursive: true, force: true });
    });
    const result = new Response('ready');
    const host = {
        fetch(_request: Request): Response | Promise<Response> {
            return result;
        }
    };
    applyFormationPressure(host, dir, dir);
    const url = 'http://127.0.0.1/api/state/apps/app/workspaces/private/groups/group/formation';
    expect(host.fetch(new Request(url))).toBe(result);
    writeFileSync(join(dir, 'formation-pressure-start.json'), '{}');
    await vi.advanceTimersByTimeAsync(35000);
    expect(host.fetch(new Request(url, { method: 'POST' }))).toBe(result);
    expect(host.fetch(new Request(url + '/other'))).toBe(result);
    const controller = new AbortController();
    const answer = host.fetch(new Request(url, { signal: controller.signal }));
    await Promise.resolve();
    controller.abort();
    const rows = () => readFileSync(join(dir, 'formation-pressure.jsonl'), 'utf8').trim().split('\n').map((v) => JSON.parse(v));
    await vi.advanceTimersByTimeAsync(18999);
    expect(rows()).toEqual([{ kind: 'started', atEpochMs: 36000, ordinal: 1, aborted: false, delayMs: 19000 }]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toBe(result);
    expect(rows()[1]).toEqual({ kind: 'released', atEpochMs: 55000, ordinal: 1, aborted: true, delayMs: 19000 });
    await vi.advanceTimersByTimeAsync(11000);
    expect(host.fetch(new Request(url))).toBe(result);
});
