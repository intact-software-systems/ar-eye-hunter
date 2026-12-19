import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { stopApiOnRtcTopologyDeliveryHealthFailure } from '../../src/runtime/rtc-topology/rtc-topology-delivery-health-shutdown.ts';

test('a worker stop failure still closes sockets, stops background tasks and waits for HTTP drain', async () => {
    const drain = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    const failures: string[] = [];
    const leaseLost = new Error('lease lost');
    let reported: Error | undefined;
    let socketsClosed = false;
    const shutdown = stopApiOnRtcTopologyDeliveryHealthFailure({
        healthFailure: Promise.reject(leaseLost),
        onHealthFailure: (error) => {
            reported = error;
        },
        stopQueueWorkers: () => {
            throw new Error('queue stop failed');
        },
        closeWebSockets: () => {
            socketsClosed = true;
        },
        stopBackgroundTasks: () => stopped.resolve(),
        shutdownHttp: () => drain.promise,
        onShutdownStepFailure: (step, error) => failures.push(step + ':' + error.message)
    });
    try {
        await stopped.promise;
        assert.equal(reported, leaseLost);
        assert.equal(socketsClosed, true);
        assert.deepEqual(failures, ['queue-workers:queue stop failed']);
        assert.equal(await Promise.race([shutdown.then(() => 'finished'), Bun.sleep(0).then(() => 'pending')]), 'pending');
    }
    finally {
        drain.resolve();
    }
    await shutdown;
});

test('a 1012 reconnect cannot submit a ticket to the fenced API while background tasks wind down', async () => {
    const accepted = Promise.withResolvers<Bun.ServerWebSocket<undefined>>();
    const closed = Promise.withResolvers<number>();
    const cleanup = Promise.withResolvers<void>();
    const admissions: string[] = [];
    const server = Bun.serve<undefined>({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request, instance) {
            if (instance.upgrade(request, { data: undefined })) {
                return;
            }
            admissions.push(new URL(request.url).pathname);
            return new Response('accepted');
        },
        websocket: {
            open: (socket) => accepted.resolve(socket),
            message: () => undefined
        }
    });
    const address = '127.0.0.1:' + server.port;
    const client = new WebSocket('ws://' + address);
    client.onclose = (event) => closed.resolve(event.code);
    const limit = AbortSignal.timeout(3000);
    const timeout = new Promise<never>((_, reject) => {
        limit.addEventListener('abort', () => reject(limit.reason), { once: true });
    });
    try {
        const socket = await Promise.race([accepted.promise, timeout]);
        const request = (path: string) => fetch('http://' + address + path, { method: 'POST', signal: limit });
        assert.equal(await (await request('/healthy')).text(), 'accepted');
        const shutdown = stopApiOnRtcTopologyDeliveryHealthFailure({
            healthFailure: Promise.reject(new Error('lease lost')),
            onHealthFailure: () => undefined,
            stopQueueWorkers: () => undefined,
            closeWebSockets: () => socket.close(1012, 'rtc-topology-delivery-lease-lost'),
            stopBackgroundTasks: () => cleanup.promise,
            shutdownHttp: () => server.stop(),
            onShutdownStepFailure: (_step, error) => {
                throw error;
            }
        });
        assert.equal(await Promise.race([closed.promise, timeout]), 1012);
        await Promise.race([request('/ticket').catch(() => undefined), timeout]);
        cleanup.resolve();
        await Promise.race([shutdown, timeout]);
        assert.deepEqual(admissions, ['/healthy']);
    }
    finally {
        cleanup.resolve();
        client.close();
        await server.stop(true);
    }
});
