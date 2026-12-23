import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { createBrowserRtcCapture } from '@shared-web/browser/rtc/create-browser-rtc-capture.ts';

import { ARENA_RALLAR_DEFAULTS } from '../../../apps/ar-eye-hunter-v1/src/game/arena-rallar-defaults.ts';
import { createDefaultBrowserServerClockFixture } from '../shared-web/connection/browser-server-clock-fixture.ts';
import { installFakeBroadcastChannelPerTest } from '../shared-web/data/rallar-data-test-runtime.ts';
import { readAuthSessionContractMocks, resetAuthSessionContractMocks } from '../shared-web/session/browser-auth-session-contract-fixture.ts';

const ARENA_LANES = [
    'realtime:rtc-realtime',
    'motion:rtc-game-input',
    'combat:rtc-game-intent',
    'arena-snapshot:rtc-game-snapshot',
    'fx:rtc-game-metrics',
    'ai-events:rtc-game-replication'
];

const mocks = readAuthSessionContractMocks();
installFakeBroadcastChannelPerTest();

let serverClocks: BrowserServerClockSession.Port[];
let arena: RallarFacade;

beforeEach(async () => {
    await resetAuthSessionContractMocks();
    configureApiClient({ apiBaseUrl: 'https://api.example.test' });
    serverClocks = [];
    mocks.initialiseMiddleware.mockImplementation(async (_session, _topicId, options) => {
        const serverClock = createDefaultBrowserServerClockFixture();
        serverClocks.push(serverClock);
        return {
            middleware: mocks.ctx.middleware,
            serverClock,
            checkpoints: [],
            rtcCaptureReceipt: createBrowserRtcCapture({
                configuration: options.rtcCaptureConfiguration,
                connectionId: { status: 'observed', value: 'arena-native' },
                record: options.diagnosticsPorts.signalingDiagnostics,
                nowEpochMs: () => 1
            }).receipt
        };
    });
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    arena = createRallarFacade();
    onTestFinished(() => arena.disconnect());
    arena.setDefaults(ARENA_RALLAR_DEFAULTS);
}, 30_000);

it('opens the lanes of the game on the first connection', async () => {
    await arena.start({ refreshRooms: false });

    expect(readLanesOfEachConnection()).toEqual([ARENA_LANES]);
});

it('opens the lanes of the game again when a send reconnects before the arena starts', async () => {
    await arena.start({ refreshRooms: false });
    const disconnected = Promise.withResolvers<void>();
    arena.ws.onLifecycle((event) => {
        if (event.kind === 'disconnected') {
            void arena.realtime.sendJson({ laneId: 'motion', peerIds: ['bob'], data: { x: 1 } }).catch(() => undefined);
            disconnected.resolve();
        }
    });

    void serverClocks[0]!.close(new Error('Server clock reading expired.'));
    await disconnected.promise;
    await vi.waitFor(() => expect(readLanesOfEachConnection()).toEqual([ARENA_LANES, ARENA_LANES]));

    await arena.start({ refreshRooms: false });

    expect(readLanesOfEachConnection()).toHaveLength(2);
});

function readLanesOfEachConnection(): (string[] | undefined)[] {
    return mocks.initialiseMiddleware.mock.calls.map(([, , options]) => options.dataChannelLanes?.map((lane) => `${lane.id}:${lane.label}`));
}
