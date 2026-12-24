import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type {
    BlackBoxRallarConnectionConfig,
    BlackBoxRallarHealthInput
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    AL_VOLATILE_SESSION_MAX_AGE_MS,
    AL_VOLATILE_SESSION_MAX_TRACKS
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import {
    createBrowserWebSocketFactory,
    createSpaBrowserRallarRuntime,
    installSpaBrowserRallarEventBridge
} from '../../shared-test/rallar-bb-test/browser-rallar-runtime-bridge.ts';
import type {
    RallarBlackBoxBrowserRallarEvent,
    RallarBlackBoxBrowserRallarRuntime,
    RallarBlackBoxBrowserTestRuntime,
    RallarBlackBoxBrowserWebSocketEvent
} from '../../shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '../../shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import { SimulatedWebSocket } from '../shared/native-websocket-fixture.ts';

const runtimeModuleLoads = vi.hoisted(() => ({ count: 0 }));

// Stands in for the page's runtime module: loading it installs the runtime and reports the load, as the real one does.
vi.mock('@shared-test/black-box-runner/browser/rallar-browser-runtime.ts', () => {
    runtimeModuleLoads.count += 1;
    const targetWindow = window as {
        __blackBoxRallar?: { readAlmUsage(): Promise<undefined>; close(): Promise<undefined>; };
        __blackBoxRallarEmit?: (event: RallarBlackBoxBrowserRallarEvent) => void;
    };
    targetWindow.__blackBoxRallarEmit?.({ kind: 'diagnostic', topic: 'rallar.browser.runtime_loaded' });
    targetWindow.__blackBoxRallar = { readAlmUsage: async () => undefined, close: async () => undefined };
    return {};
});

// The bridge keeps one runtime import per page, so a test that imports gets a bridge of its own.
async function importFreshBridge(): Promise<typeof import('../../shared-test/rallar-bb-test/browser-rallar-runtime-bridge.ts')> {
    vi.resetModules();
    return await import('../../shared-test/rallar-bb-test/browser-rallar-runtime-bridge.ts');
}

describe('browser Rallar runtime bridge', () => {
    beforeEach(() => {
        runtimeModuleLoads.count = 0;
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('reads no volatile session usage from a page that never used Rallar, and loads no runtime to read it', async () => {
        const emitted: RallarBlackBoxBrowserRallarEvent[] = [];
        const fakeWindow: {
            __blackBoxRallar?: { readAlmUsage(): Promise<undefined>; };
            __blackBoxRallarEmit: (event: RallarBlackBoxBrowserRallarEvent) => void;
        } = { __blackBoxRallarEmit: (event) => emitted.push(event) };
        vi.stubGlobal('window', fakeWindow);

        expect(await createSpaBrowserRallarRuntime().readAlmUsage()).toBeUndefined();

        expect(runtimeModuleLoads.count).toBe(0);
        expect(emitted).toEqual([]);
        expect(fakeWindow.__blackBoxRallar).toBeUndefined();
    });

    it('reads the volatile session usage through the runtime a page already installed', async () => {
        const report = { overloaded: false };
        vi.stubGlobal('window', { __blackBoxRallar: { readAlmUsage: async () => report } });

        expect(await createSpaBrowserRallarRuntime().readAlmUsage()).toBe(report);
    });

    it('reads no congestion counters from a page that never used Rallar, and loads no runtime to read them', async () => {
        const fakeWindow: { __blackBoxRallar?: { readCongestionCounters(): Promise<undefined>; }; } = {};
        vi.stubGlobal('window', fakeWindow);

        expect(await createSpaBrowserRallarRuntime().readCongestionCounters()).toBeUndefined();

        expect(runtimeModuleLoads.count).toBe(0);
        expect(fakeWindow.__blackBoxRallar).toBeUndefined();
    });

    it('reads the congestion counters through the runtime a page already installed', async () => {
        const counters = { dropped: 1, deferred: 2, handedOver: 1, rateLimited: 0, circuitOpen: 0, queuedBytesHighWater: 0 };
        vi.stubGlobal('window', { __blackBoxRallar: { readCongestionCounters: async () => counters } });

        expect(await createSpaBrowserRallarRuntime().readCongestionCounters()).toBe(counters);
    });

    it('reads the RTC paths of an installed runtime, and none of a page that never used Rallar', async () => {
        const paths = { sessionId: 'session-1', peers: [] };
        vi.stubGlobal('window', { __blackBoxRallar: { readRtcPaths: async () => paths } });
        expect(await createSpaBrowserRallarRuntime().readRtcPaths()).toBe(paths);

        vi.stubGlobal('window', {});
        expect(await createSpaBrowserRallarRuntime().readRtcPaths()).toBeUndefined();
        expect(runtimeModuleLoads.count).toBe(0);
    });

    it('propagates a coordinated send refusal through the installed browser runtime', async () => {
        const send: RallarBlackBoxBrowserRallarRuntime['send'] = async (_, deadline, signal, waitForLayout) => {
            if (!waitForLayout || !signal || !deadline) {
                throw new Error('Missing layout wait, signal or deadline');
            }
            return await waitForLayout(
                'layout',
                () => {
                    throw new Error('No observation after refusal');
                },
                deadline,
                signal
            );
        };
        vi.stubGlobal('window', { __blackBoxRallar: { send } });
        const bridge = createSpaBrowserRallarRuntime();
        const refusal = new Error('Controller refused layout');
        await expect(bridge.send({ data: 'control' }, 15000, new AbortController().signal, async () => {
            throw refusal;
        })).rejects.toBe(refusal);
    });

    it('cancels an active rtc.send inside the SPA runtime while preserving the command deadline', async () => {
        const started = Promise.withResolvers<{ deadline: number | undefined; signal: AbortSignal | undefined; }>();
        const pending = Promise.withResolvers<void>();
        vi.stubGlobal('window', {
            __blackBoxRallar: {
                send: (_payload: RallarMessagePayload, deadline?: number, signal?: AbortSignal) => {
                    started.resolve({ deadline, signal });
                    return pending.promise;
                },
                close: async () => undefined
            }
        });
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined, rallarRuntime: createSpaBrowserRallarRuntime() });
        const deadlineEpochMs = Date.now() + 30_000;
        const sending = runtime.run({ kind: 'rtc.send', commandId: 'sending', transport: 'realtime', send: { data: 'test' }, deadlineEpochMs });
        const { deadline, signal } = await started.promise;
        const beforeCancel = signal?.aborted;
        await runtime.run({ kind: 'recipe.cancel', targetCommandId: 'sending', reason: 'stop pending send' });
        pending.resolve();
        expect((await sending).ok).toBe(false);
        expect(deadline).toBe(deadlineEpochMs);
        expect(beforeCancel).toBe(false);
        expect(signal?.aborted).toBe(true);
        expect(signal?.reason).toBe('stop pending send');
    });

    it('normalizes the optional health diagnostics request at the page boundary', async () => {
        vi.stubGlobal('window', { __blackBoxRallar: { health: async (input: BlackBoxRallarHealthInput) => input } });
        const bridge = createSpaBrowserRallarRuntime();
        expect(await bridge.health({ connection: 'aliceRtc' })).toEqual({ includeRtcDiagnostics: false });
        expect(await bridge.health({ includeRtcDiagnostics: true })).toEqual({ includeRtcDiagnostics: true });
        expect(await bridge.health({ includeRtcDiagnostics: true, rtcDiagnosticsPeerIds: [] })).toEqual({
            includeRtcDiagnostics: true,
            rtcDiagnosticsPeerIds: []
        });
        expect(await bridge.health({ includeRtcDiagnostics: true, rtcDiagnosticsPeerIds: [1] })).toEqual({
            includeRtcDiagnostics: true
        });
    });

    it('validates connection configuration before calling the native runtime', async () => {
        const connect = vi.fn(async (input) => input);
        vi.stubGlobal('window', { __blackBoxRallar: { connect } });
        const bridge = createSpaBrowserRallarRuntime();
        const input = {
            connection: 'alice',
            roomRef: { applicationId: 'app', workspaceId: 'space', groupId: 'room' },
            rallar: {
                apiBaseUrl: 'https://api.example.test',
                transport: 'messages.rtc',
                messageSelector: { topicId: 'topic', typeId: 'message', access: 'granted' },
                messageTypeIds: ['message', 'other-message'],
                register: 'if-needed',
                dataChannelLanes: [{
                    id: 'reliable',
                    label: '',
                    init: { ordered: false, protocol: '' },
                    flowControl: { maxQueueItems: 20 }
                }],
                logoutOnClose: false
            }
        };
        await expect(bridge.connect(input)).resolves.toEqual(input);
        const forwarded = connect.mock.calls[0][0];
        expect(Object.keys(forwarded.rallar.dataChannelLanes[0].flowControl)).toEqual(['maxQueueItems']);

        for (
            const rallar of [
                { apiBaseUrl: 42 },
                { apiBaseUrl: input.rallar.apiBaseUrl, transport: 'unsupported' },
                { apiBaseUrl: input.rallar.apiBaseUrl, timeoutMs: Number.NaN },
                { apiBaseUrl: input.rallar.apiBaseUrl, peerIds: [4] },
                { apiBaseUrl: input.rallar.apiBaseUrl, messageTypeIds: ['message', 4] },
                { apiBaseUrl: input.rallar.apiBaseUrl, messageSelector: { topicId: 'topic', access: 'public' } },
                { apiBaseUrl: input.rallar.apiBaseUrl, dataChannelLanes: [{ id: 'lane', label: 1 }] }
            ]
        ) {
            await expect(bridge.connect({ ...input, rallar })).rejects.toThrow(TypeError);
        }
        await expect(bridge.connect({ ...input, roomRef: { groupId: 'unscoped' } })).rejects.toThrow('applicationId');
        expect(connect).toHaveBeenCalledTimes(1);
    });

    it('decodes the lane-only volatile limits of a connect, reading the age and track bounds the connect leaves out as the constants', async () => {
        const forwarded: BlackBoxRallarConnectionConfig[] = [];
        vi.stubGlobal('window', {
            __blackBoxRallar: {
                connect: async (config: BlackBoxRallarConnectionConfig) => {
                    forwarded.push(config);
                    return config;
                }
            }
        });
        const bridge = createSpaBrowserRallarRuntime();
        const input = {
            connection: 'alice',
            rallar: {
                apiBaseUrl: 'https://api.example.test',
                almVolatileLimits: { maxAdmissions: 2, maxBytes: 4_096 }
            }
        };
        const lowered = { maxAdmissions: 2, maxBytes: 4_096, maxAgeMs: 60_000, maxTracks: 2 };

        await bridge.connect(input);
        await bridge.connect({ ...input, rallar: { ...input.rallar, almVolatileLimits: lowered } });
        for (
            const almVolatileLimits of [
                { maxAdmissions: 0, maxBytes: 4_096 },
                { maxAdmissions: 2 },
                { maxAdmissions: 2, maxBytes: 1.5 },
                { maxAdmissions: 2, maxBytes: 4_096, maxAgeMs: 0 },
                { maxAdmissions: 2, maxBytes: 4_096, maxTracks: 1.5 },
                { maxAdmissions: 2, maxBytes: 4_096, maxWindowMs: 1 }
            ]
        ) {
            await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almVolatileLimits } }))
                .rejects.toThrow(
                    'rallar.almVolatileLimits must name maxAdmissions and maxBytes and may name maxAgeMs and maxTracks, ' +
                        'each a positive integer.'
                );
        }
        // Only the well-formed limits reached the native runtime.
        expect(forwarded.map((config) => config.rallar.almVolatileLimits)).toEqual([
            {
                maxAdmissions: 2,
                maxBytes: 4_096,
                maxAgeMs: AL_VOLATILE_SESSION_MAX_AGE_MS,
                maxTracks: AL_VOLATILE_SESSION_MAX_TRACKS
            },
            lowered
        ]);
    });

    it('decodes the lane-only publication limits of a connect, keeping the defaults when it names none and refusing any other shape with the decoder\'s issues', async () => {
        const forwarded: BlackBoxRallarConnectionConfig[] = [];
        vi.stubGlobal('window', {
            __blackBoxRallar: {
                connect: async (config: BlackBoxRallarConnectionConfig) => {
                    forwarded.push(config);
                    return config;
                }
            }
        });
        const bridge = createSpaBrowserRallarRuntime();
        const input = { connection: 'alice', rallar: { apiBaseUrl: 'https://api.example.test' } };
        const lowered = { maxStreams: 4, maxStagedValues: 2, maxStagedBytes: 8_192 };

        await bridge.connect(input);
        await bridge.connect({ ...input, rallar: { ...input.rallar, almPublicationLimits: lowered } });
        await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almPublicationLimits: { ...lowered, maxWindowMs: 1 } } }))
            .rejects.toThrow(
                new TypeError(
                    '$.almPublicationLimits.maxWindowMs: Expected only maxStreams, maxStagedValues and maxStagedBytes.'
                )
            );
        await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almPublicationLimits: { maxStreams: 0, maxStagedValues: 2 } } }))
            .rejects.toThrow(
                new TypeError(
                    '$.almPublicationLimits.maxStreams: Expected a positive safe integer. ' +
                        '$.almPublicationLimits.maxStagedBytes: Expected a positive safe integer.'
                )
            );
        await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almPublicationLimits: 'small' } }))
            .rejects.toThrow(new TypeError('$.almPublicationLimits: Expected a publication stage limits object.'));
        // Only the well-formed limits reached the native runtime; a connect naming none leaves the product defaults.
        expect(forwarded.map((config) => config.rallar.almPublicationLimits)).toEqual([undefined, lowered]);
    });

    it('decodes the lane-only ordered track rate of a connect, keeping the default when it names none and refusing any other shape with the decoder\'s issues', async () => {
        const forwarded: BlackBoxRallarConnectionConfig[] = [];
        vi.stubGlobal('window', {
            __blackBoxRallar: {
                connect: async (config: BlackBoxRallarConnectionConfig) => {
                    forwarded.push(config);
                    return config;
                }
            }
        });
        const bridge = createSpaBrowserRallarRuntime();
        const input = { connection: 'alice', rallar: { apiBaseUrl: 'https://api.example.test' } };
        const raised = { sendsPerSecond: 1_000, burst: 1_000 };

        await bridge.connect(input);
        await bridge.connect({ ...input, rallar: { ...input.rallar, almOrderedTrackRate: raised } });
        await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almOrderedTrackRate: { ...raised, maxTracks: 1 } } }))
            .rejects.toThrow(new TypeError('$.almOrderedTrackRate.maxTracks: Expected only sendsPerSecond and burst.'));
        await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almOrderedTrackRate: { sendsPerSecond: 0 } } }))
            .rejects.toThrow(
                new TypeError(
                    '$.almOrderedTrackRate.sendsPerSecond: Expected a positive safe integer. ' +
                        '$.almOrderedTrackRate.burst: Expected a positive safe integer.'
                )
            );
        await expect(bridge.connect({ ...input, rallar: { ...input.rallar, almOrderedTrackRate: 'fast' } }))
            .rejects.toThrow(new TypeError('$.almOrderedTrackRate: Expected an ordered track rate limits object.'));
        // Only the well-formed figures reached the native runtime; a connect naming none leaves the shipped default.
        expect(forwarded.map((config) => config.rallar.almOrderedTrackRate)).toEqual([undefined, raised]);
    });

    it('installs and restores the SPA browser event bridge', async () => {
        const previousEmitter = vi.fn();
        const fakeWindow: {
            __blackBoxRallarEmit?: (event: RallarBlackBoxBrowserRallarEvent) => void | Promise<void>;
        } = {
            __blackBoxRallarEmit: previousEmitter
        };
        const runtime: Pick<RallarBlackBoxBrowserTestRuntime, 'receiveRallarBrowserEvent'> = {
            receiveRallarBrowserEvent: vi.fn()
        };
        vi.stubGlobal('window', fakeWindow);

        const restore = installSpaBrowserRallarEventBridge(runtime);
        await fakeWindow.__blackBoxRallarEmit?.({
            kind: 'message',
            topic: 'rallar.test.message',
            connection: 'aliceRtc'
        });

        expect(runtime.receiveRallarBrowserEvent).toHaveBeenCalledWith({
            kind: 'message',
            topic: 'rallar.test.message',
            connection: 'aliceRtc'
        });

        restore();
        expect(fakeWindow.__blackBoxRallarEmit).toBe(previousEmitter);
    });

    it('connects native WebSocket effects and removes event listeners through the bridge', async () => {
        const constructed: Array<{ readonly socket: SimulatedWebSocket; readonly protocols: string | string[] | undefined; }> = [];
        const binarySends: Uint8Array[] = [];
        class NativeBridgeSocket extends SimulatedWebSocket {
            constructor(url: string, protocols?: string | string[]) {
                super(url);
                constructed.push({ socket: this, protocols });
            }
            override send(data: Parameters<WebSocket['send']>[0]): number {
                if (this.readyState === WebSocket.OPEN && ArrayBuffer.isView(data)) {
                    binarySends.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
                    return data.byteLength;
                }
                return super.send(data);
            }
        }
        vi.stubGlobal('WebSocket', NativeBridgeSocket);
        const socket = createBrowserWebSocketFactory()('wss://control.example.test/agent', ['control.v1']);
        const native = constructed[0].socket;
        expect(constructed[0].protocols).toEqual(['control.v1']);
        expect(socket.url).toBe('wss://control.example.test/agent');
        const received: string[] = [];
        const receive = (event: RallarBlackBoxBrowserWebSocketEvent) => {
            if (!(event instanceof MessageEvent) || typeof event.data !== 'string') {
                throw new TypeError('Expected a native text message');
            }
            received.push(event.data);
        };
        socket.addEventListener?.('message', receive);
        await native.open();
        expect(socket.readyState).toBe(WebSocket.OPEN);
        socket.send('outgoing');
        expect(native.sent).toEqual(['outgoing']);
        socket.send(new Uint8Array([0, 1, 2, 3]).subarray(1, 3));
        expect(binarySends).toEqual([new Uint8Array([1, 2])]);
        await native.receive('incoming');
        socket.removeEventListener?.('message', receive);
        await native.receive('after unsubscribe');
        expect(received).toEqual(['incoming']);
        socket.close(1000, 'done');
        expect(native.closedWith).toEqual({ code: 1000, reason: 'done' });
        expect(socket.readyState).toBe(WebSocket.CLOSED);
    });

    it('starts no runtime import for a page that already installed the runtime', async () => {
        const bridge = await importFreshBridge();
        vi.stubGlobal('window', { __blackBoxRallar: { readAlmUsage: async () => undefined } });

        bridge.startSpaBrowserRallarRuntimeImport();
        await Promise.resolve();

        expect(runtimeModuleLoads.count).toBe(0);
    });

    it('starts the runtime import before any command, and the first command awaits that same import', async () => {
        const bridge = await importFreshBridge();
        vi.stubGlobal('window', {});

        bridge.startSpaBrowserRallarRuntimeImport();
        await vi.waitFor(() => expect(runtimeModuleLoads.count).toBe(1));
        bridge.startSpaBrowserRallarRuntimeImport();
        await bridge.createSpaBrowserRallarRuntime().close();

        expect(runtimeModuleLoads.count).toBe(1);
    });
});
