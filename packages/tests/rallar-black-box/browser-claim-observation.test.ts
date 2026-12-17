import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { expect, it, vi } from 'vitest';

import { createBrowserClaimProbe } from '../../../apps/rallar-black-box/scripts/postgres-observation/create-browser-claim-probe.ts';

it('distinguishes expiration of a never-claimed dispatch from claim, early removal and overdue work still held at teardown', async ({ onTestFinished }) => {
    const storage = await mkdtemp(join(tmpdir(), 'browser-claim-'));
    onTestFinished(() => rm(storage, { recursive: true, force: true }));
    await build({
        configFile: false,
        logLevel: 'error',
        plugins: [createBrowserClaimProbe({
            RALLAR_BLACK_BOX_API_MODE: 'postgres',
            RALLAR_BLACK_BOX_STORAGE_DIR: storage,
            VITE_RALLAR_API_BASE_URL: 'http://127.0.0.1:18080'
        })],
        resolve: { alias: { '@shared': resolve('packages/shared') } },
        build: {
            target: 'es2023',
            lib: { entry: resolve('packages/tests/rallar-black-box/browser-claim-fixture.ts'), formats: ['es'], fileName: () => 'fixture.mjs' }
        }
    });
    const fixture = await import(join(storage, 'headless-claims', 'fixture.mjs'));
    const exposures: { effectId: string; heldMs: number; }[] = [];
    vi.stubGlobal('window', {
        __answerDelay: async () => 12,
        async __answerHeld(effectId: string, heldMs: number) {
            // A concurrent commit requests a head read while the rotation read is held.
            expect(Reflect.get(globalThis, '__readBrowserClaims')()).not.toContainEqual(expect.objectContaining({ stage: 'page-start' }));
            exposures.push({ effectId, heldMs });
        }
    });
    onTestFinished(() => {
        vi.unstubAllGlobals();
    });
    expect(await fixture.runBrowserClaimFixture()).toBe(1);
    expect(exposures).toEqual([{ effectId: 'dispatch:peer:delivered', heldMs: expect.any(Number) }]);
    expect(exposures[0].heldMs).toBeGreaterThanOrEqual(10);
    const noReads = { pages: 0, newPages: 0, visits: 0 };
    expect(Reflect.get(globalThis, '__readBrowserClaims')()).toEqual([
        { effectId: 'dispatch:peer:delivered', stage: 'queued', atEpochMs: 100, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'selector-delay', atEpochMs: 100, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'page-start', atEpochMs: 100, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'new-page-start', atEpochMs: 100, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'row-visit', atEpochMs: 100, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'not-due', atEpochMs: 100, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'deferred', atEpochMs: 101, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'claimable', atEpochMs: 102, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:delivered', stage: 'claimed', atEpochMs: 103, expiresAtMs: 200, selector: { pages: 12, newPages: 6, visits: 5 } },
        { effectId: 'dispatch:peer:removed', stage: 'queued', atEpochMs: 103, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:removed', stage: 'removed-unclaimed', atEpochMs: 103, expiresAtMs: 200, selector: noReads },
        { effectId: 'dispatch:peer:expired', stage: 'queued', atEpochMs: 103, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:explicit', stage: 'queued', atEpochMs: 103, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:explicit', stage: 'removed-unclaimed', atEpochMs: 200, expiresAtMs: 200, selector: noReads },
        { effectId: 'dispatch:peer:expired', stage: 'expired-unclaimed', atEpochMs: 200, expiresAtMs: 200, selector: noReads },
        { effectId: 'dispatch:peer:due', stage: 'queued', atEpochMs: 200, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:due', stage: 'expired-unclaimed', atEpochMs: 200, expiresAtMs: 200, selector: noReads },
        { effectId: 'dispatch:peer:sweep', stage: 'queued', atEpochMs: 200, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:sweep', stage: 'expired-unclaimed', atEpochMs: 200, expiresAtMs: 200, selector: noReads },
        { effectId: 'dispatch:peer:lookup', stage: 'queued', atEpochMs: 200, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:lookup', stage: 'expired-unclaimed', atEpochMs: 200, expiresAtMs: 200, selector: noReads },
        { effectId: 'dispatch:peer:pending', stage: 'queued', atEpochMs: 201, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:pending', stage: 'page-start', atEpochMs: 201, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:pending', stage: 'new-page-start', atEpochMs: 201, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:pending', stage: 'row-visit', atEpochMs: 201, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:pending', stage: 'expired-skip', atEpochMs: 201, expiresAtMs: 200 },
        { effectId: 'dispatch:peer:pending', stage: 'pending-at-teardown', atEpochMs: 201, expiresAtMs: 200, selector: { pages: 5, newPages: 1, visits: 1 } }
    ]);
}, 30000);
