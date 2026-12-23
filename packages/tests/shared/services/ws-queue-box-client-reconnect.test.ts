import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    createDefaultWsQueueBoxClientService,
    DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

interface ReconnectTestConfig {
    readonly newConnectionRequestId?: () => string;
    readonly reconnect?: Partial<WsQueueBoxClientService.ReconnectOptions>;
}

class Unanswered extends Error {}

interface FailingReconnectInput {
    readonly randomUnit: number;
    readonly toFailure: (attempt: number) => Error | Promise<never>;
}

interface FailingReconnect {
    readonly client: JsonWebSocketClient;
    readonly service: WsQueueBoxClientService;
    readonly readWaitsMs: () => number[];
}

interface SwitchableReconnect {
    readonly client: JsonWebSocketClient;
    readonly service: WsQueueBoxClientService;
    readonly socket: TestWebSocket;
    setServerReachable(reachable: boolean): void;
    setEligible(eligible: boolean): void;
}

/** One way a dropped or ended socket does not end in giving up. */
interface NoExhaustion {
    readonly name: string;
    readonly happen: (reconnect: SwitchableReconnect) => Promise<void>;
}

describe('WsQueueBoxClientService reconnect lifecycle', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('reuses one ticket identity after a lost response within one reconnect action', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('WebSocket', TestWebSocket);
        const requestIds: Array<string | undefined> = [];
        let loseNextResponse = false;
        const socket = new JsonWebSocketClient(async (options) => {
            requestIds.push(options.requestId);
            if (loseNextResponse) {
                loseNextResponse = false;
                throw new Error('ticket response lost');
            }
            return `ws://test?requestId=${options.requestId}`;
        }, createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(socket, {
            newConnectionRequestId: () => 'reconnect-request-1',
            reconnect: {
                maxAttempts: 2,
                connectTimeoutMsecs: 0,
                retryIntervalMsecs: 0,
                maxRetryIntervalMsecs: 0
            }
        });

        const initialConnect = socket.connect({ requestId: 'initial-request' });
        await Promise.resolve();
        const initialSocket = TestWebSocket.instances[0];
        initialSocket.open();
        await initialConnect;
        requestIds.length = 0;
        TestWebSocket.instances.length = 0;
        service.enableReconnect();
        loseNextResponse = true;
        initialSocket.disconnect(1006, 'network-lost');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(1));

        const connected = TestWebSocket.instances[0];
        connected.open();

        expect(requestIds).toEqual(['reconnect-request-1', 'reconnect-request-1']);
    });

    it('requests a new ticket identity when an issued ticket fails to open within one reconnect action', async () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const requestIds: Array<string | undefined> = [];
        let requestSequence = 0;
        const socket = new JsonWebSocketClient((options) => {
            requestIds.push(options.requestId);
            return `ws://test?requestId=${options.requestId}`;
        }, createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(socket, {
            newConnectionRequestId: () => `reconnect-request-${++requestSequence}`,
            reconnect: {
                maxAttempts: 2,
                connectTimeoutMsecs: 0,
                retryIntervalMsecs: 0,
                maxRetryIntervalMsecs: 0
            }
        });

        const initialConnect = socket.connect({ requestId: 'initial-request' });
        await Promise.resolve();
        const initialSocket = TestWebSocket.instances[0];
        initialSocket.open();
        await initialConnect;
        requestIds.length = 0;
        TestWebSocket.instances.length = 0;
        service.enableReconnect();
        initialSocket.disconnect(1006, 'network-lost');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(1));
        // The server issued this ticket; it expires, so replaying its identity could never authenticate.
        TestWebSocket.instances[0].disconnect(1006, 'ticket rejected');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(2));
        TestWebSocket.instances[1].open();

        expect(requestIds).toEqual(['reconnect-request-1', 'reconnect-request-2']);
    });

    it('allocates a new ticket request identity for a later reconnect action', async () => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const requestIds: Array<string | undefined> = [];
        let requestSequence = 0;
        const socket = new JsonWebSocketClient((options) => {
            requestIds.push(options.requestId);
            return `ws://test?requestId=${options.requestId}`;
        }, createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(socket, {
            newConnectionRequestId: () => `reconnect-request-${++requestSequence}`,
            reconnect: {
                connectTimeoutMsecs: 0,
                retryIntervalMsecs: 0,
                maxRetryIntervalMsecs: 0
            }
        });

        const initialConnect = socket.connect({ requestId: 'initial-request' });
        await Promise.resolve();
        const initialSocket = TestWebSocket.instances[0];
        initialSocket.open();
        await initialConnect;
        requestIds.length = 0;
        TestWebSocket.instances.length = 0;
        service.enableReconnect();
        initialSocket.disconnect(1006, 'network-lost');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(1));
        const first = TestWebSocket.instances[0];
        first.open();
        await vi.waitFor(() => expect(service.readHealth().reconnecting).toBe(false));

        first.disconnect(1006, 'network-lost-again');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(2));
        const second = TestWebSocket.instances[1];
        second.open();

        expect(requestIds).toEqual(['reconnect-request-1', 'reconnect-request-2']);
    });

    it('reconnects after an unexpected WebSocket close while reconnect is enabled', async () => {
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const first = await openInitialConnection(client);
        service.enableReconnect();

        first.disconnect(1006, 'network-lost');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(2));
        TestWebSocket.instances[1].open();

        await vi.waitFor(() =>
            expect(service.readHealth()).toMatchObject({
                reconnectEnabled: true,
                reconnecting: false,
                readyState: 'open'
            })
        );
    });

    it('reconnects at once when its silent socket is dropped, and ignores what that socket still reports', async () => {
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const silent = await openInitialConnection(client);
        service.enableReconnect();
        const closes: { readonly code: number; readonly reason: string; readonly wasClean: boolean; }[] = [];
        const frames: unknown[] = [];
        client.onWebsocketCallbacksDo('observer', {
            onClose: ({ code, reason, wasClean }) => closes.push({ code, reason, wasClean })
        });
        client.onWebSocketMessageDo('observer', { onMessage: async (frame) => void frames.push(frame) });

        client.dropSilentSocket();
        expect(silent.closedWith).toBeDefined();
        expect(closes).toEqual([{ code: 1006, reason: 'silent-socket', wasClean: false }]);
        // Before the replacement exists, and once it is open.
        silent.receive('{"late":1}');
        silent.disconnect(1000, 'connection-replaced');
        await vi.waitFor(() => expect(TestWebSocket.instances).toHaveLength(2));
        TestWebSocket.instances[1].open();
        silent.receive('{"late":2}');
        silent.disconnect(1000, 'connection-replaced');

        await vi.waitFor(() => expect(service.readHealth()).toMatchObject({ readyState: 'open', reconnecting: false }));
        expect(service.readHealth()).toMatchObject({ reconnectEnabled: true, replaced: false });
        expect(closes).toHaveLength(1);
        expect(frames).toEqual([]);
        expect(TestWebSocket.instances).toHaveLength(2);
    });

    it('drops nothing when no socket is open', async () => {
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        createDefaultReconnectService(client).enableReconnect();
        client.dropSilentSocket();
        await Promise.resolve();
        expect(TestWebSocket.instances).toEqual([]);
    });

    it('yields a replaced session connection without requesting another socket, and reads replaced until a later connect enables reconnect', async () => {
        vi.useFakeTimers();
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const socket = await openInitialConnection(client);
        service.enableReconnect();
        expect(service.readHealth().replaced).toBe(false);

        socket.disconnect(1000, 'connection-replaced');
        await vi.advanceTimersByTimeAsync(5_000);

        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false,
            reconnectExhausted: false,
            isOpen: false,
            replaced: true
        });
        expect(TestWebSocket.instances).toHaveLength(1);

        await openInitialConnection(client);
        service.enableReconnect();
        expect(service.readHealth()).toMatchObject({ replaced: false, isOpen: true });
    });

    it('ends reconnect on the server close of a logged-out session without requesting another socket or reading replaced', async () => {
        vi.useFakeTimers();
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        socket.disconnect(1000, 'auth-logout');
        await vi.advanceTimersByTimeAsync(5_000);

        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false,
            reconnectAttempts: 0,
            reconnectExhausted: false,
            isOpen: false,
            replaced: false
        });
        expect(TestWebSocket.instances).toHaveLength(1);
    });

    it('keeps reading replaced when a logged-out close follows the replacement on the same connection', async () => {
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        socket.disconnect(1000, 'connection-replaced');
        socket.disconnect(1000, 'auth-logout');

        expect(service.readHealth()).toMatchObject({ reconnectEnabled: false, replaced: true });
        expect(TestWebSocket.instances).toHaveLength(1);
    });

    it('does not reconnect after an intentional service close', async () => {
        vi.useFakeTimers();
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        service.close(1000, 'rallar-disconnect');
        socket.disconnect(1000, 'rallar-disconnect');
        await vi.advanceTimersByTimeAsync(5_000);

        expect(socket.closedWith).toEqual({ code: 1000, reason: 'rallar-disconnect' });
        expect(TestWebSocket.instances).toHaveLength(1);
        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false
        });
    });

    it('opens no socket when its reconnect gets a ticket after the service was closed', async () => {
        vi.useFakeTimers();
        let connectionRequests = 0;
        const lateTicket = Promise.withResolvers<string>();
        const client = new JsonWebSocketClient(
            () => ++connectionRequests === 1 ? 'ws://test?ticket=first' : lateTicket.promise,
            createPassThroughTransportFaultPort()
        );
        const service = createDefaultReconnectService(client);
        const first = await openInitialConnection(client);
        service.enableReconnect();
        first.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(0);
        expect(service.readHealth().reconnecting).toBe(true);

        await service.close(1000, 'connection-ended');
        lateTicket.resolve('ws://test?ticket=late');
        await vi.advanceTimersByTimeAsync(0);

        expect(TestWebSocket.instances).toEqual([first]);
        expect(service.readHealth().reconnecting).toBe(false);
        expect(connectionRequests).toBe(2);
    });

    it('stops a pending reconnect loop when reconnect is disabled', async () => {
        vi.useFakeTimers();
        let connectionRequests = 0;
        const client = new JsonWebSocketClient(() => {
            if (++connectionRequests > 1) {
                throw new Error('offline');
            }
            return 'ws://test';
        }, createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client);
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        socket.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(0);
        expect(service.readHealth().reconnecting).toBe(true);

        service.disableReconnect();
        await vi.advanceTimersByTimeAsync(5_000);

        expect(connectionRequests).toBe(2);
        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false
        });
    });

    it('gives up after the configured reconnect attempts', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        let connectionRequests = 0;
        const client = new JsonWebSocketClient(() => {
            if (++connectionRequests > 1) {
                throw new Error('offline');
            }
            return 'ws://test';
        }, createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client, {
            reconnect: { maxAttempts: 3, retryIntervalMsecs: 0, maxRetryIntervalMsecs: 0 }
        });
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        socket.disconnect(1006, 'network-lost');
        await vi.waitFor(() => expect(service.readHealth().reconnectExhausted).toBe(true));

        expect(connectionRequests).toBe(4);
        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false,
            reconnectAttempts: 3,
            maxReconnectAttempts: 3,
            reconnectExhausted: true
        });
    });

    it.each([
        { spread: 'the shortest waits', randomUnit: 0, waitsMs: [250, 500, 1_000, 1_250, 1_250] },
        { spread: 'the longest waits', randomUnit: 1, waitsMs: [750, 1_500, 3_000, 3_750, 3_750] }
    ])('tries a few seconds apart while the server is out of reach, with $spread', async ({ randomUnit, waitsMs }) => {
        const attempts = await startFailingReconnect({ randomUnit, toFailure: () => new Unanswered() });

        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts.readWaitsMs().slice(0, 5)).toEqual(waitsMs);
        expect(attempts.service.readHealth()).toMatchObject({ reconnecting: true, reconnectExhausted: false });
    });

    it('backs off up to 20 s, and never longer, from a server that answers with failures', async () => {
        const attempts = await startFailingReconnect({ randomUnit: 1, toFailure: () => new Error('refused') });

        await vi.advanceTimersByTimeAsync(80_000);

        expect(attempts.readWaitsMs()).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 20_000, 20_000]);
    });

    it('keeps backing off from a failing server when some requests get no answer', async () => {
        const attempts = await startFailingReconnect({
            randomUnit: 0.5,
            toFailure: (attempt) => attempt % 3 === 0 ? new Unanswered() : new Error('refused')
        });

        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts.readWaitsMs().slice(0, 8)).toEqual([500, 1_000, 500, 2_000, 4_000, 1_000, 8_000, 16_000]);
    });

    it('stops after about two minutes while the server is out of reach', async () => {
        const attempts = await startFailingReconnect({ randomUnit: 0.5, toFailure: () => new Unanswered() });

        await vi.advanceTimersByTimeAsync(120_000);
        expect(attempts.service.readHealth().reconnectExhausted).toBe(false);
        await vi.advanceTimersByTimeAsync(20_000);

        expect(attempts.service.readHealth()).toMatchObject({ reconnectAttempts: 55, reconnectExhausted: true });
    });

    it('stops after about four minutes when every try hangs until its timeout', async () => {
        const attempts = await startFailingReconnect({ randomUnit: 0.5, toFailure: () => new Promise<never>(() => {}) });

        await vi.advanceTimersByTimeAsync(200_000);
        expect(attempts.service.readHealth().reconnectExhausted).toBe(false);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts.service.readHealth().reconnectExhausted).toBe(true);
    });

    it.each([
        { limit: 'tries', toFailure: () => new Unanswered(), untilExhaustedMs: 140_000 },
        { limit: 'time', toFailure: () => new Promise<never>(() => {}), untilExhaustedMs: 260_000 }
    ])('tells its socket callbacks once that it gave up when it is out of $limit', async ({ toFailure, untilExhaustedMs }) => {
        const attempts = await startFailingReconnect({ randomUnit: 0.5, toFailure });
        const reports = recordExhaustionReports(attempts.client, attempts.service);

        await vi.advanceTimersByTimeAsync(100_000);
        expect(reports).toEqual([]);
        await vi.advanceTimersByTimeAsync(untilExhaustedMs + 300_000);

        expect(reports).toEqual([{ reconnectEnabled: false, reconnectExhausted: true }]);
    });

    it.each(
        [
            {
                name: 'another connect of the session replaced it',
                happen: async ({ socket }) => socket.disconnect(1000, 'connection-replaced')
            },
            {
                name: 'the server closed a logged-out session',
                happen: async ({ socket }) => socket.disconnect(1000, 'auth-logout')
            },
            {
                name: 'its session ended while it retried',
                happen: async ({ socket, setServerReachable, setEligible }) => {
                    setServerReachable(false);
                    socket.disconnect(1006, 'network-lost');
                    await vi.advanceTimersByTimeAsync(0);
                    setEligible(false);
                }
            },
            {
                name: 'reconnect was disabled while it retried',
                happen: async ({ socket, service, setServerReachable }) => {
                    setServerReachable(false);
                    socket.disconnect(1006, 'network-lost');
                    await vi.advanceTimersByTimeAsync(0);
                    service.disableReconnect();
                }
            },
            {
                name: 'a later try connected',
                happen: async ({ socket, setServerReachable }) => {
                    setServerReachable(false);
                    socket.disconnect(1006, 'network-lost');
                    await vi.advanceTimersByTimeAsync(0);
                    setServerReachable(true);
                    await vi.advanceTimersByTimeAsync(500);
                    TestWebSocket.instances.at(-1)?.open();
                }
            }
        ] satisfies readonly NoExhaustion[]
    )('does not tell that it gave up when $name, and still tells once when a later drop exhausts it', async ({ happen }) => {
        const reconnect = await startSwitchableReconnect();
        const { client, service } = reconnect;
        const reports = recordExhaustionReports(client, service);

        await happen(reconnect);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(reports).toEqual([]);
        expect(service.readHealth()).toMatchObject({ reconnecting: false, reconnectExhausted: false });

        reconnect.setServerReachable(true);
        reconnect.setEligible(true);
        const later = await openInitialConnection(client);
        service.enableReconnect();
        reconnect.setServerReachable(false);
        later.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(60_000);

        expect(service.readHealth().reconnectExhausted).toBe(true);
        expect(reports).toEqual([{ reconnectEnabled: false, reconnectExhausted: true }]);
    });

    it('aborts the real pending socket when an individual reconnect attempt times out', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client, {
            reconnect: { maxAttempts: 1, connectTimeoutMsecs: 25, retryIntervalMsecs: 0, maxRetryIntervalMsecs: 0 }
        });
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        socket.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(0);
        expect(TestWebSocket.instances).toHaveLength(2);
        const pending = TestWebSocket.instances[1];
        expect(pending.readyState).toBe(TestWebSocket.CONNECTING);

        await vi.advanceTimersByTimeAsync(25);

        expect(pending.closedWith).toEqual({ code: 1000, reason: 'connect-aborted' });
        expect(pending.readyState).toBe(TestWebSocket.CLOSED);
        expect(client.ws).toBeUndefined();
        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false,
            reconnectAttempts: 1,
            maxReconnectAttempts: 1,
            reconnectExhausted: true
        });
    });

    it('does not reconnect when reconnect eligibility is false', async () => {
        vi.useFakeTimers();
        const client = new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
        const service = createDefaultReconnectService(client, { reconnect: { canReconnect: () => false } });
        const socket = await openInitialConnection(client);
        service.enableReconnect();

        socket.disconnect(1006, 'network-lost');
        await vi.advanceTimersByTimeAsync(5_000);

        expect(TestWebSocket.instances).toHaveLength(1);
        expect(service.readHealth()).toMatchObject({
            reconnectEnabled: false,
            reconnecting: false,
            reconnectAttempts: 0,
            reconnectExhausted: false
        });
    });
});

function createDefaultReconnectService(
    socket: JsonWebSocketClient,
    config: ReconnectTestConfig = {}
): WsQueueBoxClientService {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(new Map()),
        socket,
        sessionId: 'session-1',
        serverPeerId: 'server',
        newConnectionRequestId: config.newConnectionRequestId,
        reconnect: { ...DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS, ...config.reconnect }
    });
    onTestFinished(() => service.close(1000, 'test-finished'));
    return service;
}

async function startFailingReconnect({ randomUnit, toFailure }: FailingReconnectInput): Promise<FailingReconnect> {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(randomUnit);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const attemptedAtMs: number[] = [];
    let connected = false;
    const client = new JsonWebSocketClient(async () => {
        if (!connected) {
            return 'ws://test';
        }
        attemptedAtMs.push(Date.now());
        const failure = await toFailure(attemptedAtMs.length);
        throw failure;
    }, createPassThroughTransportFaultPort());
    const service = createDefaultReconnectService(client, {
        reconnect: { isUnanswered: (error) => error instanceof Unanswered }
    });
    const socket = await openInitialConnection(client);
    connected = true;
    service.enableReconnect();
    socket.disconnect(1006, 'network-lost');
    return {
        client,
        service,
        readWaitsMs: () => attemptedAtMs.slice(1).map((atMs, index) => atMs - attemptedAtMs[index])
    };
}

/** A client that gives up after three tries, whose server and session the test takes away and brings back. */
async function startSwitchableReconnect(): Promise<SwitchableReconnect> {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let reachable = true;
    let eligible = true;
    const client = new JsonWebSocketClient(() => {
        if (!reachable) {
            throw new Error('offline');
        }
        return 'ws://test';
    }, createPassThroughTransportFaultPort());
    const service = createDefaultReconnectService(client, {
        reconnect: { maxAttempts: 3, canReconnect: () => eligible }
    });
    const socket = await openInitialConnection(client);
    service.enableReconnect();
    return {
        client,
        service,
        socket,
        setServerReachable: (next) => {
            reachable = next;
        },
        setEligible: (next) => {
            eligible = next;
        }
    };
}

/** What the client's health reads each time it tells a socket callback that it gave up reconnecting. */
function recordExhaustionReports(
    client: JsonWebSocketClient,
    service: WsQueueBoxClientService
): readonly Pick<WsQueueBoxClientService.Health, 'reconnectEnabled' | 'reconnectExhausted'>[] {
    const reports: Pick<WsQueueBoxClientService.Health, 'reconnectEnabled' | 'reconnectExhausted'>[] = [];
    client.onWebsocketCallbacksDo('exhaustion-observer', {
        onReconnectExhausted: () => {
            const { reconnectEnabled, reconnectExhausted } = service.readHealth();
            reports.push({ reconnectEnabled, reconnectExhausted });
        }
    });
    return reports;
}

async function openInitialConnection(client: JsonWebSocketClient): Promise<TestWebSocket> {
    const connected = client.connect();
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1);
    if (!socket) {
        throw new Error('Connecting the client must create a WebSocket');
    }
    socket.open();
    await connected;
    return socket;
}
