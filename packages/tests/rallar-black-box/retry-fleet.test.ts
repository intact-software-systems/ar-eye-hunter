import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { computeRtcSignalingTrace } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import { computeRetryFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-retry-fleet.ts';
import { retryModeForAgent } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';

import { createRetryReplayProbe, readRetryReplayMode } from '../../../apps/rallar-black-box/scripts/postgres-observation/create-retry-replay-probe.ts';
import { writeBrowserObservation } from '../../../apps/rallar-black-box/scripts/postgres-observation/write-browser-observation.ts';

const fleet = { RALLAR_BLACK_BOX_RETRY_REPLAY: 'near', RALLAR_BLACK_BOX_SCHEDULING_DELAY: 'dispatch-control' };

it('keeps the retry intervention exclusive to the controlled schedule', () => {
    expect(readRetryReplayMode({})).toBeUndefined();
    expect(readRetryReplayMode(fleet)).toBe('near');
    expect(readRetryReplayMode({ ...fleet, RALLAR_BLACK_BOX_RETRY_REPLAY: 'fresh' })).toBe('fresh');
    for (
        const other of [
            { RALLAR_BLACK_BOX_RETRY_REPLAY: 'unknown' },
            { RALLAR_BLACK_BOX_SCHEDULING_DELAY: undefined }
        ]
    ) {
        expect(() => readRetryReplayMode({ ...fleet, ...other })).toThrow();
    }
});

it('stands before each offer a page sends and each answer it takes in, in the code as it is', async () => {
    const probe = createRetryReplayProbe({
        RALLAR_BLACK_BOX_API_MODE: 'postgres',
        RALLAR_BLACK_BOX_STORAGE_DIR: '/storage',
        VITE_RALLAR_API_BASE_URL: 'http://127.0.0.1:18080'
    });
    const observe = async (path: string) => {
        const source = await readFile(resolve(path), 'utf8');
        return String(Reflect.apply(probe.transform as (code: string, id: string) => string, undefined, [source, resolve(path)]));
    };
    const finish = () => Reflect.apply(probe.buildEnd as () => void, undefined, []);
    expect(await observe('packages/shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts'))
        .toMatch(/async send\(payload: QRtcSignalingMessage\): Promise<void> \{\nconst waitForRetry = retryReplay\?\.beforeSend\(payload\)/);
    expect(finish).toThrow('Retry replay missed /packages/shared/services/web-rtc-connection-service.ts');
    expect(await observe('packages/shared/services/web-rtc-connection-service.ts'))
        .toMatch(/if \(signal\.right\) \{\nif \(retryReplay && .*await retryReplay\.beforeReceipt\(signal\.right\)\) return;/);
    expect(finish).not.toThrow();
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
    vi.stubGlobal('window', { __readRetryReplay: () => null });
    await writeBrowserObservation(page, 'controller-01', directory);
    expect(await readFile(join(storage, 'retry-controller-01.json'), 'utf8')).toBe('null');
    vi.stubGlobal('window', { __readBrowserSockets: () => [] });
    await expect(writeBrowserObservation(page, 'controller-02', directory)).rejects.toThrow();
});

it('rotates the three treatments inside every runner and across each browser position', () => {
    for (let index = 1; index <= 75; index++) {
        const id = 'controller-' + String(index).padStart(2, '0');
        const modes = (['boundary-0', 'boundary-1', 'boundary-2'] as const).map((plan) => {
            expect(readRetryReplayMode({ ...fleet, RALLAR_BLACK_BOX_RETRY_REPLAY: plan })).toBe(plan);
            return retryModeForAgent(plan, id);
        });
        expect(modes.sort()).toEqual(['after', 'before', 'renewed']);
        expect(retryModeForAgent('boundary-0', id)).toBe(['before', 'after', 'renewed'][(index - 1) % 3]);
    }
    expect(() => retryModeForAgent('boundary-1', 'controller-76')).toThrow();
});

it('counts unselected and misassigned journals against their assigned arm even when another arm is missing', () => {
    const trace = computeRtcSignalingTrace({ runId: 'test', events: [], timings: [] });
    const journals = new Map([['controller-01', 'null'], ['controller-02', '{"mode":"before"}']]);
    expect(computeRetryFleet(trace, journals, 'boundary-1')).toMatchObject({
        arms: [
            { mode: 'before', journals: 0 },
            { mode: 'after', journals: 1, unselected: 1 },
            { mode: 'renewed', journals: 1, invalidJournals: 1 }
        ]
    });
});
