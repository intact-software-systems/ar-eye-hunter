import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createRenewalHold, readRestartC } from '../../../apps/rallar-black-box/scripts/postgres-observation/topology-health/renewal-hold.ts';

const c = 'http://127.0.0.1:18162';
const settings = {
    RALLAR_BLACK_BOX_RESTART_C: 'true',
    RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'true',
    RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control',
    VITE_RALLAR_API_BASE_URL_C: c
};

afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
});

it('requires an isolated observable experiment on a loopback third API', () => {
    expect(readRestartC({})).toBe(false);
    expect(readRestartC(settings)).toBe(true);
    expect(readRestartC({ ...settings, RALLAR_BLACK_BOX_INJECT_CLOSING_FAILURE: '0' })).toBe(true);
    for (
        const invalid of [
            { RALLAR_BLACK_BOX_CAPTURE_LIVENESS: 'false' },
            { RALLAR_BLACK_BOX_RESTART_C: '1' },
            { RALLAR_BLACK_BOX_INJECT_CLOSING_FAILURE: '1' },
            { RALLAR_BLACK_BOX_FORMATION_PRESSURE: 'stalls' },
            { VITE_RALLAR_API_BASE_URL_C: 'https://example.org' }
        ]
    ) {
        expect(() => readRestartC({ ...settings, ...invalid })).toThrow();
    }
});

it('withholds one answered renewal on C only after opening, past the actual lease', async ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'renewal-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    vi.useFakeTimers({ now: 200 });
    for (const [key, value] of Object.entries(settings)) {
        vi.stubEnv(key, value);
    }
    vi.stubEnv('RALLAR_API_BASE_URL', 'http://127.0.0.1:18160');
    expect(createRenewalHold(dir, dir)).toBeUndefined();
    vi.stubEnv('RALLAR_API_BASE_URL', c);
    const hold = createRenewalHold(dir, dir);
    expect(hold?.(30000)).toBeUndefined();
    const path = join(dir, 'renewal-hold.json');
    expect(existsSync(path)).toBe(false);
    writeFileSync(join(dir, 'opening-complete.json'), '{}');
    let released = false;
    const pending = hold?.(30000)?.then(() => {
        released = true;
    });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ atEpochMs: 200, leaseDurationMs: 30000 });
    expect(hold?.(30000)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(30000);
    expect(released).toBe(false);
    await vi.runAllTimersAsync();
    await pending;
    expect(released).toBe(true);
});
