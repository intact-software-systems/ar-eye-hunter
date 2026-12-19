import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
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
    const remaining = new Set(['agent', 'second']);
    expect(openingReceiptAt(JSON.stringify(event), 'run', remaining)).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify(event), 'run', remaining)).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify({ ...event, agentId: 'foreign' }), 'run', remaining)).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify({ ...event, agentId: 'second', atEpochMs: 8 }), 'run', remaining)).toBe(8);
    expect(openingReceiptAt(JSON.stringify(event), 'other')).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify({ ...event, replayed: true }), 'run')).toBeUndefined();
    expect(openingReceiptAt(JSON.stringify({ ...event, value: { ...event.value, connection: 'other' } }), 'run')).toBeUndefined();
});

it('requires exclusive dispatch control', () => {
    const settings = { RALLAR_BLACK_BOX_FORMATION_PRESSURE: '1', RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control' };
    expect(readFormationPressure({})).toBeUndefined();
    expect(readFormationPressure(settings)).toBe('delay');
    expect(readFormationPressure({ ...settings, RALLAR_BLACK_BOX_FORMATION_PRESSURE: 'paired' })).toBe('paired');
    for (const key of ['RTC_RESERVE', 'RETRY_REPLAY', 'ANSWER_DELAY', 'WRITE_PRESSURE', 'GROUP_READ_REPLAY', 'SCHEDULING_DELAY', 'FORMATION_PRESSURE']) {
        expect(() => readFormationPressure({ ...settings, ['RALLAR_BLACK_BOX_' + key]: 'bad' })).toThrow();
    }
});

it('pairs each held response with one independent handler read on the same schedule', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'formation-paired-'));
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(directory, { recursive: true, force: true });
    });
    const url = 'http://127.0.0.1/api/state/apps/app/workspaces/private/groups/group/formation';
    const requests: Request[] = [];
    const responses: Response[] = [];
    const handler = Promise.withResolvers<void>();
    const host = {
        fetch(request: Request): Response | Promise<Response> {
            requests.push(request);
            const response = new Response('private');
            responses.push(response);
            if (requests.length === 4) {
                return handler.promise.then(() => response);
            }
            return response;
        }
    };
    applyFormationPressure(host, { directory, storage: directory, mode: 'paired' });
    const caller = new AbortController();
    const live = new Request(url, { signal: caller.signal, headers: { 'x-fixture': 'private' } });
    expect(host.fetch(live)).toBe(responses[0]);
    writeFileSync(join(directory, 'formation-pressure-start.json'), '{}');
    const first = host.fetch(live);
    await vi.advanceTimersByTimeAsync(2400);
    const second = host.fetch(live);
    await vi.advanceTimersByTimeAsync(100);
    expect(requests).toHaveLength(5);
    handler.resolve();
    caller.abort();
    await vi.advanceTimersByTimeAsync(16499);
    const journal = (name: string) =>
        readFileSync(join(directory, 'formation-' + name + '.jsonl'), 'utf8')
            .trim().split('\n').map((row) => JSON.parse(row));
    for (const index of [2, 4]) {
        expect(requests[index].signal.aborted).toBe(false);
        expect(requests[index].headers.get('x-fixture')).toBe('private');
        expect(responses[index].bodyUsed).toBe(true);
    }
    expect(journal('load')).toEqual([
        { kind: 'started', ordinal: 1, atEpochMs: 1000, status: null },
        { kind: 'released', ordinal: 1, atEpochMs: 1000, status: 200 },
        { kind: 'started', ordinal: 2, atEpochMs: 3400, status: null },
        { kind: 'released', ordinal: 2, atEpochMs: 3400, status: 200 }
    ]);
    expect(journal('pressure')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toBe(responses[1]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await second).toBe(responses[3]);
    expect(journal('pressure').slice(2)).toEqual([
        { kind: 'released', ordinal: 1, atEpochMs: 20000, aborted: true, delayMs: 19000 },
        { kind: 'released', ordinal: 2, atEpochMs: 22500, aborted: true, delayMs: 19000 }
    ]);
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
    applyFormationPressure(host, { directory: dir, storage: dir, mode: 'delay' });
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

it('replays independent GETs via the real handler only after opening and never persists request data', async ({ onTestFinished }) => {
    const env = { RALLAR_BLACK_BOX_FORMATION_PRESSURE: 'load', RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control' };
    expect(readFormationPressure(env)).toBe('load');
    expect(() => readFormationPressure({ ...env, RALLAR_BLACK_BOX_RTC_RESERVE: '1' })).toThrow();
    const directory = mkdtempSync(join(tmpdir(), 'formation-load-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const original = new Request('http://127.0.0.1/api/state/apps/app/workspaces/private/groups/group/formation', { headers: { 'x-fixture': 'private' } });
    const requests: Request[] = [];
    const responses: Response[] = [];
    const host = {
        fetch(request: Request) {
            requests.push(request);
            const result = new Response('private');
            responses.push(result);
            return result;
        }
    };
    applyFormationPressure(host, { directory, storage: directory, mode: 'load' });
    host.fetch(original);
    expect(requests).toEqual([original]);
    writeFileSync(join(directory, 'formation-pressure-start.json'), '{}');
    const live = host.fetch(original);
    expect(live).toBe(responses[1]);
    const read = () => readFileSync(join(directory, 'formation-pressure.jsonl'), 'utf8');
    await expect.poll(() => read().trim().split('\n').length).toBe(24);
    expect(new Set(requests).size).toBe(13);
    expect(requests.every((r) => r.headers.get('x-fixture') === 'private' && r.url === original.url)).toBe(true);
    expect(responses.slice(2).every((r) => r.bodyUsed)).toBe(true);
    expect(live.bodyUsed).toBe(false);
    expect(read()).not.toContain('private');
    expect(read().trim().split('\n').map((v) => JSON.parse(v)).filter((v) => v.kind === 'released' && v.status === 200)).toHaveLength(12);
});

it('bounds outstanding and total load and records rejected reads without leaking errors', async ({ onTestFinished }) => {
    const directory = mkdtempSync(join(tmpdir(), 'formation-load-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const live = new Request('http://127.0.0.1/api/state/apps/app/workspaces/private/groups/group/formation');
    const gate = Promise.withResolvers<void>();
    let issued = 0;
    const host = {
        async fetch(request: Request) {
            if (request !== live) {
                issued++;
                await gate.promise;
                throw Error('private');
            }
            return new Response();
        }
    };
    applyFormationPressure(host, { directory, storage: directory, mode: 'load' });
    writeFileSync(join(directory, 'formation-pressure-start.json'), '{}');
    for (let i = 0; i < 60; i++) {
        await host.fetch(live);
    }
    expect(issued).toBe(120);
    gate.resolve();
    const read = () => readFileSync(join(directory, 'formation-pressure.jsonl'), 'utf8');
    await expect.poll(() => read().trim().split('\n').length).toBe(1080);
    expect(issued).toBe(540);
    expect(read()).not.toContain('private');
    expect(read().trim().split('\n').map((v) => JSON.parse(v)).filter((v) => v.kind === 'released' && v.status === 0)).toHaveLength(540);
});

it.each(['sustained', 'stalls'] as const)('replays bounded live reads throughout closing under %s', async (mode) => {
    const directory = mkdtempSync(join(tmpdir(), 'formation-long-'));
    vi.useFakeTimers({ now: 1000 });
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
    onTestFinished(() => {
        wait.mockRestore();
        vi.useRealTimers();
        rmSync(directory, { recursive: true, force: true });
    });
    const env = { RALLAR_BLACK_BOX_FORMATION_PRESSURE: mode, RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control' };
    expect(readFormationPressure(env)).toBe(mode);
    const live = new Request('http://127.0.0.1/api/state/apps/app/workspaces/private/groups/group/formation');
    const host = {
        fetch(_request: Request): Response | Promise<Response> {
            return new Response();
        }
    };
    vi.stubEnv('RALLAR_BLACK_BOX_FORMATION_CONCURRENCY', '541');
    onTestFinished(() => {
        vi.unstubAllEnvs();
    });
    expect(() => applyFormationPressure(host, { directory, storage: directory, mode })).toThrow(/concurrency/);
    vi.stubEnv('RALLAR_BLACK_BOX_FORMATION_CONCURRENCY', '540');
    applyFormationPressure(host, { directory, storage: directory, mode, thirdReplica: true });
    writeFileSync(join(directory, 'formation-pressure-start.json'), '{}');
    const requests = Array.from({ length: 46 }, () => host.fetch(live));
    expect(readFileSync(join(directory, 'formation-load.jsonl'), 'utf8').trim().split('\n')).toHaveLength(540);
    await vi.advanceTimersByTimeAsync(27000);
    await Promise.all(requests);
    const count = (name: string) => readFileSync(join(directory, 'formation-' + name + '.jsonl'), 'utf8').trim().split('\n').length;
    expect(count('load')).toBe(46 * 12 * 2);
    expect(count('pressure')).toBe(46 * 2);
    if (mode === 'stalls') {
        expect(count('stalls')).toBe(13);
    }
    await vi.advanceTimersByTimeAsync(3000);
    expect(host.fetch(live)).toBeInstanceOf(Response);
    expect(count('load')).toBe(46 * 12 * 2);
});
