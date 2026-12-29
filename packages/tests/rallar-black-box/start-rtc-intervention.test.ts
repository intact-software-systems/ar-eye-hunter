import { afterEach, expect, it, vi } from 'vitest';

import { startRtcIntervention } from '../../../tests/playwright/rallar-black-box/start-rtc-intervention.ts';

afterEach(() => {
    vi.unstubAllEnvs();
});

const input = { runId: 'run', storage: '', signal: new AbortController().signal };

it('does nothing with no opt-in and rejects a remote host or missing disposable identity before connecting', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://example.invalid:5432/postgres');
    await (await startRtcIntervention(input)).stop();
    vi.stubEnv('RALLAR_BLACK_BOX_FORMATION_PRESSURE', '1');
    vi.stubEnv('RALLAR_BLACK_BOX_SCHEDULING_DELAY', 'dispatch-control');
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '123');
    await expect(startRtcIntervention(input)).rejects.toThrow('loopback');
    vi.stubEnv('DATABASE_URL', 'postgres://127.0.0.1:5432/postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', undefined);
    await expect(startRtcIntervention(input)).rejects.toThrow('identity');
});
