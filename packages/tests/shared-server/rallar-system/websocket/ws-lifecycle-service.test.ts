import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    initWsLifecycle,
    type RallarWsLifecycleCloseInput,
    type RallarWsLifecycleSocketService
} from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { ConnectionContext, type WebSocketServerCallbacks } from '@shared/websocket/json-web-socket-server.ts';
import { readHoldsLiveLease } from './test-support/read-holds-live-lease.ts';

const CLOSE_FACTS: RallarWsLifecycleCloseInput = {
    sessionId: 'session-1',
    generationId: 'generation-1',
    generationStartedAtEpochMs: 1_000,
    disconnectedAtEpochMs: 2_000,
    reason: 'socket-closed'
};

describe('ws lifecycle service', () => {
    it.each([false, true])('joins both started close enqueues when one fails: %s', async (fails) => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const client = Promise.withResolvers<void>();
        const group = Promise.withResolvers<void>();
        const scheduled: Array<() => Promise<void>> = [];
        const released: string[] = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), {
            now: () => 2_000,
            enqueueClientSessionDisconnect: () => client.promise,
            enqueueGroupSessionCleanup: () => group.promise,
            hasCloseFacts: () => true,
            releaseCloseFacts: (input) => released.push(input.sessionId),
            readHoldsLease: readHoldsLiveLease,
            retry: retryConfig(scheduled)
        });
        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        let completed = false;
        const stopping = Promise.resolve(runtime.stop()).then(() => {
            completed = true;
        });
        try {
            expect(callbacks.has('handle-ws-lifecycle')).toBe(false);
            if (fails) {
                client.reject(new Error('client enqueue failed'));
            }
            else {
                client.resolve();
            }
            await flushLifecycle();
            expect(completed, 'producer stop completed while group enqueue was still running').toBe(false);
            group.resolve();
            await stopping;
            expect(completed).toBe(true);
            expect(scheduled).toEqual([]);
            expect(released).toContain('session-1');
        }
        finally {
            client.resolve();
            group.resolve();
            await stopping;
            errors.mockRestore();
        }
    });

    it('reads its own lease before enqueuing both closes of a socket it holds', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const lease = Promise.withResolvers<boolean>();
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.resolve()),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: () => lease.promise,
            retry: retryConfig()
        };
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), handlers);

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();
        expect(handlers.enqueueClientSessionDisconnect).not.toHaveBeenCalled();
        expect(handlers.enqueueGroupSessionCleanup).not.toHaveBeenCalled();

        lease.resolve(true);
        await flushLifecycle();

        expect(handlers.enqueueGroupSessionCleanup).toHaveBeenCalledWith(CLOSE_FACTS);
        expect(handlers.enqueueClientSessionDisconnect).toHaveBeenCalledWith(CLOSE_FACTS);
        expect(handlers.releaseCloseFacts).toHaveBeenCalledWith(CLOSE_FACTS);
        expect(runtime.getPendingCloseCount()).toBe(0);
    });

    it('releases the close facts and enqueues no close when its own lease is not live', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const scheduled: Array<() => Promise<void>> = [];
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.resolve()),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: () => Promise.resolve(false),
            retry: retryConfig(scheduled)
        };
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), handlers);

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        await flushLifecycle();

        expect(handlers.enqueueClientSessionDisconnect).not.toHaveBeenCalled();
        expect(handlers.enqueueGroupSessionCleanup).not.toHaveBeenCalled();
        expect(handlers.releaseCloseFacts).toHaveBeenCalledWith(CLOSE_FACTS);
        expect(runtime.getPendingCloseCount()).toBe(0);
        expect(scheduled).toEqual([]);
    });

    it('retries a throwing lease read on the enqueue retry schedule', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const scheduled: Array<() => Promise<void>> = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.resolve()),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: vi.fn<() => Promise<boolean>>()
                .mockRejectedValueOnce(new Error('lease read failed'))
                .mockResolvedValueOnce(true),
            retry: retryConfig(scheduled)
        };
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), handlers);
        try {
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();

            expect(handlers.enqueueClientSessionDisconnect).not.toHaveBeenCalled();
            expect(handlers.enqueueGroupSessionCleanup).not.toHaveBeenCalled();
            expect(handlers.releaseCloseFacts).not.toHaveBeenCalled();
            expect(runtime.getPendingCloseCount()).toBe(1);
            expect(scheduled).toHaveLength(1);

            await scheduled.shift()?.();

            expect(handlers.enqueueGroupSessionCleanup).toHaveBeenCalledWith(CLOSE_FACTS);
            expect(handlers.enqueueClientSessionDisconnect).toHaveBeenCalledWith(CLOSE_FACTS);
            expect(handlers.releaseCloseFacts).toHaveBeenCalledWith(CLOSE_FACTS);
            expect(runtime.getPendingCloseCount()).toBe(0);
        }
        finally {
            errors.mockRestore();
        }
    });

    it('reads its own lease again on a retry and enqueues no more once it is lost', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const scheduled: Array<() => Promise<void>> = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.reject(new Error('client enqueue failed'))),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: vi.fn<() => Promise<boolean>>()
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false),
            retry: retryConfig(scheduled)
        };
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), handlers);
        try {
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();
            expect(scheduled).toHaveLength(1);

            await scheduled.shift()?.();

            expect(handlers.enqueueClientSessionDisconnect).toHaveBeenCalledTimes(1);
            expect(handlers.enqueueGroupSessionCleanup).toHaveBeenCalledTimes(1);
            expect(handlers.releaseCloseFacts).toHaveBeenCalledWith(CLOSE_FACTS);
            expect(runtime.getPendingCloseCount()).toBe(0);
            expect(scheduled).toEqual([]);
        }
        finally {
            errors.mockRestore();
        }
    });

    it('enqueues no close when it stops during the lease read', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const lease = Promise.withResolvers<boolean>();
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.resolve()),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: () => lease.promise,
            retry: retryConfig()
        };
        const runtime = initWsLifecycle(createLifecycleSocketService(callbacks), handlers);

        closeLifecycleSocket(callbacks, 'generation-1', 1_000);
        const stopping = runtime.stop();
        lease.resolve(true);
        await stopping;

        expect(handlers.enqueueClientSessionDisconnect).not.toHaveBeenCalled();
        expect(handlers.enqueueGroupSessionCleanup).not.toHaveBeenCalled();
        expect(handlers.releaseCloseFacts).toHaveBeenCalledWith(CLOSE_FACTS);
    });

    it('schedules durable enqueue failure after attempting both cleanup commands', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const failure = new Error('durable client cleanup unavailable');
        const scheduled: Array<() => Promise<void>> = [];
        const groupCleanupInputs: RallarWsLifecycleCloseInput[] = [];
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const handlers = {
            now: () => 2_000,
            enqueueClientSessionDisconnect: vi.fn(() => Promise.reject(failure)),
            enqueueGroupSessionCleanup: (input: RallarWsLifecycleCloseInput) => {
                groupCleanupInputs.push(input);
                return Promise.resolve();
            },
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: readHoldsLiveLease,
            retry: retryConfig(scheduled)
        };
        initWsLifecycle(createLifecycleSocketService(callbacks), handlers);
        try {
            closeLifecycleSocket(callbacks, 'generation-1', 1_000);
            await flushLifecycle();

            expect(groupCleanupInputs).toEqual([CLOSE_FACTS]);
            expect(scheduled).toHaveLength(1);
        }
        finally {
            errors.mockRestore();
        }
    });

    it('clamps close capture time to each monotonic websocket generation start', async () => {
        const callbacks = new Map<string, WebSocketServerCallbacks>();
        const captured: number[] = [];
        const handlers = {
            now: () => 900,
            enqueueClientSessionDisconnect: vi.fn((input: RallarWsLifecycleCloseInput) => {
                captured.push(input.disconnectedAtEpochMs);
                return Promise.resolve();
            }),
            enqueueGroupSessionCleanup: vi.fn(() => Promise.resolve()),
            hasCloseFacts: () => true,
            releaseCloseFacts: vi.fn(),
            readHoldsLease: readHoldsLiveLease,
            retry: retryConfig()
        };
        initWsLifecycle(createLifecycleSocketService(callbacks), handlers);

        closeLifecycleSocket(callbacks, 'generation-a', 1_000);
        await flushLifecycle();
        closeLifecycleSocket(callbacks, 'generation-b', 1_001);
        await flushLifecycle();

        expect(captured).toEqual([1_000, 1_001]);
    });
});

function createLifecycleSocketService(
    callbacks: Map<string, WebSocketServerCallbacks>
): RallarWsLifecycleSocketService {
    return {
        socket: {
            onWebsocketCallbacksDo: (id, callback) => {
                callbacks.set(id, callback);
            },
            removeWebsocketCallbackById: (id) => callbacks.delete(id)
        }
    };
}

function closeLifecycleSocket(
    callbacks: Map<string, WebSocketServerCallbacks>,
    generationId: string,
    generationStartedAtEpochMs: number
): void {
    const connection = new ConnectionContext(
        { id: 'session-1', socket: new LifecycleTestWebSocket(), generationId, generationStartedAtEpochMs }
    );
    callbacks.get('handle-ws-lifecycle')?.onClose?.(connection, new CloseEvent('close'));
}

class LifecycleTestWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly binaryType: BinaryType = 'blob';
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readonly readyState = WebSocket.OPEN;
    readonly url = 'ws://lifecycle-test';
    onclose = null;
    onerror = null;
    onmessage = null;
    onopen = null;

    close(): void {}

    send(): number {
        return 1;
    }
}

function retryConfig(scheduled: Array<() => Promise<void>> = []) {
    return {
        delaysMs: [1],
        schedule: (_delayMs: number, retry: () => Promise<void>) => {
            scheduled.push(retry);
            return () => undefined;
        }
    };
}

async function flushLifecycle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}
