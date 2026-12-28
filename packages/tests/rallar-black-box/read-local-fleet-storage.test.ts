import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { readLocalFleetStorage } from '../../../apps/rallar-black-box/scripts/postgres-observation/read-local-fleet-storage.ts';

it('refuses to observe the browsers of a remote API', () => {
    onTestFinished(() => {
        vi.unstubAllEnvs();
    });
    const storage = join(tmpdir(), 'test-local-api');
    vi.stubEnv('RALLAR_BLACK_BOX_STORAGE_DIR', storage);
    vi.stubEnv('RALLAR_BLACK_BOX_CLOSE_EVIDENCE_DIR', join(storage, 'close-evidence'));
    vi.stubEnv('RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID', '1');
    vi.stubEnv('RALLAR_BLACK_BOX_API_MODE', 'postgres');
    vi.stubEnv('RALLAR_BLACK_BOX_SIGNALING_SCHEDULE', 'waves');
    const local = { spaUrl: 'http://127.0.0.1:18163', controlUrl: 'ws://127.0.0.1:18164/control', apiBaseUrl: 'http://127.0.0.1:18160' };
    expect(readLocalFleetStorage(local)).toBe(storage);
    expect(() => readLocalFleetStorage({ ...local, apiBaseUrl: 'https://api.example.test' })).toThrow();
});
