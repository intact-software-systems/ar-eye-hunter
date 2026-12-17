import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { readRetryReplayMode } from '../../../apps/rallar-black-box/scripts/postgres-observation/create-browser-claim-probe.ts';
import { writeBrowserClaims } from '../../../apps/rallar-black-box/scripts/postgres-observation/write-browser-claims.ts';

const fleet = { RALLAR_BLACK_BOX_RETRY_REPLAY: 'near', RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control' };

it('keeps the retry intervention exclusive to the controlled schedule', () => {
    expect(readRetryReplayMode({})).toBeUndefined();
    expect(readRetryReplayMode(fleet)).toBe('near');
    expect(readRetryReplayMode({ ...fleet, RALLAR_BLACK_BOX_RETRY_REPLAY: 'fresh' })).toBe('fresh');
    for (
        const other of [
            { RALLAR_BLACK_BOX_RETRY_REPLAY: 'unknown' },
            { RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'sustained' },
            { RALLAR_BLACK_BOX_ANSWER_DELAY: 'neither' },
            { RALLAR_BLACK_BOX_GROUP_READ_REPLAY: '1' },
            { RALLAR_BLACK_BOX_WRITE_PRESSURE: 'control' }
        ]
    ) {
        expect(() => readRetryReplayMode({ ...fleet, ...other })).toThrow();
    }
});

it('preserves an untargeted page separately from a missing replay observation', async ({ onTestFinished }) => {
    const storage = await mkdtemp(join(tmpdir(), 'retry-fleet-'));
    onTestFinished(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        return rm(storage, { recursive: true, force: true });
    });
    const page = { url: () => 'http://127.0.0.1:18163/', evaluate: async <T>(read: () => T) => read() };
    for (const [key, value] of Object.entries(fleet)) {
        vi.stubEnv(key, value);
    }
    const directory = join(storage, 'close-evidence');
    vi.stubGlobal('window', { __readBrowserClaims: () => [], __readRetryReplay: () => null });
    await writeBrowserClaims(page, 'controller-01', directory);
    expect(await readFile(join(storage, 'retry-controller-01.json'), 'utf8')).toBe('null');
    vi.stubGlobal('window', { __readBrowserClaims: () => [] });
    await expect(writeBrowserClaims(page, 'controller-02', directory)).rejects.toThrow();
    expect(await readFile(join(storage, 'browser-claims-controller-02.jsonl'), 'utf8')).toBe('');
});
