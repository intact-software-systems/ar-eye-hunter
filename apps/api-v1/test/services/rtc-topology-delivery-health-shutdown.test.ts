import { test } from 'bun:test';
import assert from 'node:assert/strict';

import {
    RtcTopologyDeliveryDatabaseUnreachableError,
    RtcTopologyDeliveryLeaseLostError
} from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { RtcTopologyDeliveryCorruptionError } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-validation.ts';

import {
    computeHealthStopDeadlineMs,
    stopApiAfterHealthFailure
} from '../../src/runtime/rtc-topology/rtc-topology-delivery-health-shutdown.ts';

test('only a database still unreachable at its limit shortens the stop', () => {
    const unreachable = new RtcTopologyDeliveryDatabaseUnreachableError('out of reach');
    const others = [
        new RtcTopologyDeliveryLeaseLostError('lease lost'),
        new RtcTopologyDeliveryCorruptionError('stored row refused'),
        Object.assign(new Error('replay failed'), { code: 'ECONNREFUSED' }),
        new Error('renewal failed', { cause: unreachable })
    ];

    assert.equal(computeHealthStopDeadlineMs(unreachable, 60_000), 5_000);
    assert.equal(computeHealthStopDeadlineMs(unreachable, 2_000), 2_000);
    assert.deepEqual(others.map((failure) => computeHealthStopDeadlineMs(failure, 60_000)), others.map(() => 60_000));
});

test('a worker stop failure, after the sockets closed, still stops background tasks and waits for HTTP drain', async () => {
    const drain = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    const failures: string[] = [];
    const leaseLost = new Error('lease lost');
    let reported: Error | undefined;
    let socketsClosed = false;
    const shutdown = stopApiAfterHealthFailure({
        healthFailure: leaseLost,
        onHealthFailure: (error) => {
            reported = error;
        },
        stopReceivingClusterNotices: () => undefined,
        stopQueueWorkers: () => {
            throw new Error('queue stop failed');
        },
        closeWebSockets: () => {
            socketsClosed = true;
        },
        stopBackgroundTasks: () => stopped.resolve(),
        shutdownHttp: () => drain.promise,
        closeRemainingHttp: async () => undefined,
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
    await assert.rejects(shutdown, { message: 'The stop after a health failure failed at: queue-workers' });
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
        const shutdown = stopApiAfterHealthFailure({
            healthFailure: new Error('lease lost'),
            onHealthFailure: () => undefined,
            stopReceivingClusterNotices: () => undefined,
            stopQueueWorkers: () => undefined,
            closeWebSockets: () => socket.close(1012, 'rtc-topology-delivery-lease-lost'),
            stopBackgroundTasks: () => cleanup.promise,
            shutdownHttp: () => server.stop(),
            closeRemainingHttp: async () => undefined,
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

test('a lease loss stops cluster notices and closes sockets before it waits for in-flight queue work', async () => {
    const inFlightQueueWork = Promise.withResolvers<void>();
    const steps: string[] = [];
    const record = (step: string) => () => {
        steps.push(step);
    };
    const shutdown = stopApiAfterHealthFailure({
        healthFailure: new Error('lease lost'),
        onHealthFailure: record('health-report'),
        stopReceivingClusterNotices: record('stop-cluster-notices'),
        stopQueueWorkers: async () => {
            steps.push('stop-queue-workers');
            await inFlightQueueWork.promise;
            steps.push('queue-workers-joined');
        },
        closeWebSockets: record('close-websockets'),
        stopBackgroundTasks: record('stop-background-tasks'),
        shutdownHttp: async () => record('stop-http')(),
        closeRemainingHttp: async () => undefined,
        onShutdownStepFailure: (_step, error) => {
            throw error;
        }
    });
    await Bun.sleep(0);
    const beforeJoin = [...steps];
    inFlightQueueWork.resolve();
    await shutdown;

    assert.deepEqual(beforeJoin, [
        'health-report',
        'stop-cluster-notices',
        'stop-http',
        'close-websockets',
        'stop-queue-workers'
    ]);
    assert.deepEqual(steps.slice(beforeJoin.length), ['queue-workers-joined', 'stop-background-tasks']);
});

test('a request that still waits when the workers and background tasks have stopped does not hold the process', async () => {
    const received = Promise.withResolvers<void>();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () => {
            received.resolve();
            return new Promise<Response>(() => undefined);
        }
    });
    const steps: string[] = [];
    try {
        const answer = fetch('http://127.0.0.1:' + server.port).then(() => 'answered', () => 'closed');
        await received.promise;

        await stopApiAfterHealthFailure({
            healthFailure: new Error('lease lost'),
            onHealthFailure: () => undefined,
            stopReceivingClusterNotices: () => undefined,
            stopQueueWorkers: () => void steps.push('queue-workers'),
            closeWebSockets: () => undefined,
            stopBackgroundTasks: () => void steps.push('background-tasks'),
            shutdownHttp: async () => await server.stop(),
            closeRemainingHttp: async () => {
                steps.push('remaining-http');
                await server.stop(true);
            },
            onShutdownStepFailure: (_step, error) => {
                throw error;
            }
        });

        assert.equal(await answer, 'closed');
        assert.deepEqual(steps, ['queue-workers', 'background-tasks', 'remaining-http']);
    }
    finally {
        await server.stop(true);
    }
});
