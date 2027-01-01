import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { applyFormationPressure, readFormationPressure } from '../../../apps/rallar-black-box/scripts/postgres-observation/formation-pressure.ts';
import { HeartbeatDelay } from '../../../apps/rallar-black-box/scripts/postgres-observation/heartbeat/heartbeat-delay.ts';

it('requires a matching isolated formation treatment and delays only the third API', () => {
    const env = {
        RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'true',
        RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control',
        RALLAR_BLACK_BOX_HEARTBEAT_DELAY: 'early',
        RALLAR_BLACK_BOX_FORMATION_PRESSURE: 'stalls',
        VITE_RALLAR_API_BASE_URL_C: 'http://127.0.0.1:18162'
    };
    expect(() => HeartbeatDelay.forReplica({ ...env, RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'false' })).toThrow(/Heartbeat delay/);
    expect(() => HeartbeatDelay.forReplica({ ...env, RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'control' })).toThrow(/dispatch-control/);
    expect(HeartbeatDelay.forReplica({})).toBeUndefined();
    expect(() => readFormationPressure({ RALLAR_BLACK_BOX_HEARTBEAT_DELAY: 'early' })).toThrow(/Heartbeat delay/);
    expect(() => HeartbeatDelay.forReplica({ ...env, RALLAR_BLACK_BOX_FORMATION_PRESSURE: '1' })).toThrow();
    expect(() => HeartbeatDelay.forReplica({ ...env, RALLAR_BLACK_BOX_HEARTBEAT_DELAY: 'bad' })).toThrow();
    expect(HeartbeatDelay.forReplica({ ...env, RALLAR_API_BASE_URL: 'http://127.0.0.1:18160' })).toBeUndefined();
    expect(HeartbeatDelay.forReplica({ ...env, RALLAR_API_BASE_URL: env.VITE_RALLAR_API_BASE_URL_C })).toBeInstanceOf(HeartbeatDelay);
});

it('needs the whole cohort, whose third API has the 15 heartbeats it holds', () => {
    const env = {
        RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'true',
        RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control',
        RALLAR_BLACK_BOX_HEARTBEAT_DELAY: 'early',
        RALLAR_BLACK_BOX_FORMATION_PRESSURE: 'stalls',
        VITE_RALLAR_API_BASE_URL_C: 'http://127.0.0.1:18162'
    };
    expect(() => readFormationPressure({ ...env, RALLAR_BLACK_BOX_SIGNALING_AGENTS: '30' })).toThrow(/75 agents, not 30/);
    expect(readFormationPressure({ ...env, RALLAR_BLACK_BOX_SIGNALING_AGENTS: '75' })).toBe('stalls');
    expect(readFormationPressure(env)).toBe('stalls');
});

it.each([['early', 0], ['late', 24000]] as const)('bounds the %s delay by time and cohort size', async (mode, offset) => {
    vi.useFakeTimers();
    try {
        const delay = new HeartbeatDelay(mode);
        expect(delay.wait(1000)).toBeUndefined();
        delay.arm(1000);
        const first = 1000 + offset;
        expect(delay.wait(first - 1)).toBeUndefined();
        expect(delay.wait(first + 4000)).toBeUndefined();
        const holds = Array.from({ length: 15 }, (_, i) => delay.wait(i === 0 ? first : first + 3999));
        expect(holds.every((p) => p instanceof Promise)).toBe(true);
        expect(delay.wait(first)).toBeUndefined();
        let done = false;
        const completed = Promise.all(holds).then(() => {
            done = true;
        });
        await vi.advanceTimersByTimeAsync(39350);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await completed;
    }
    finally {
        vi.useRealTimers();
    }
});

it('arms once at the first closing formation GET, leaving opening traffic untouched', async ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'heartbeat-trigger-'));
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
        vi.useRealTimers();
        rmSync(dir, { recursive: true, force: true });
    });
    const heartbeatDelay = new HeartbeatDelay('early');
    const host = {
        fetch(_request: Request, _server: object): Response | Promise<Response> {
            return new Response();
        }
    };
    applyFormationPressure(host, { directory: dir, storage: dir, mode: 'stalls', heartbeatDelay });
    const request = new Request('http://127.0.0.1/api/state/apps/app/workspaces/w/groups/g/formation');
    await host.fetch(request, {});
    expect(heartbeatDelay.wait(1000)).toBeUndefined();
    writeFileSync(join(dir, 'formation-pressure-start.json'), '{}');
    vi.setSystemTime(1001);
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(1000);
    const response = host.fetch(request, {});
    clock.mockRestore();
    expect(heartbeatDelay.wait(1000)).toBeUndefined();
    const held = heartbeatDelay.wait(1001);
    expect(held).toBeInstanceOf(Promise);
    await vi.advanceTimersByTimeAsync(4000);
    const retry = host.fetch(request, {});
    expect(heartbeatDelay.wait(5001)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(40000);
    await Promise.all([held, response, retry]);
});
