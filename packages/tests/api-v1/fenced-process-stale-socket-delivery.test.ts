import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { describe, expect, it } from 'vitest';
import { stopApiOnRtcTopologyDeliveryHealthFailure } from '../../../apps/api-v1/src/runtime/rtc-topology/rtc-topology-delivery-health-shutdown.ts';
import {
    createFrozenProcessCluster,
    toNamedGenerations,
    type ClusterProcess
} from '../shared-server/rallar-system/queue-pubsub/frozen-process-cluster-fixture.ts';

/**
 * A process frozen past its RTC topology delivery lease still holds a browser's old WebSocket in its connection map,
 * keyed by session id, while the browser has reconnected to another process under a new connect generation. A row
 * the other process commits for that new generation reaches the frozen process through its pub/sub subscription, and
 * its live send resolves the recipient by session id alone, so an open old socket would get the frame. The shutdown
 * that the lease loss starts stops receiving cluster notices and closes its sockets before it joins the queue workers
 * (`stopApiOnRtcTopologyDeliveryHealthFailure`), so no notice that arrives after the fence writes a frame.
 */
describe('a fenced process\'s cluster delivery to a session that reconnected elsewhere', () => {
    it('writes no frame to a socket after its lease-loss fence, while the shutdown joins in-flight queue work', async () => {
        const cluster = await createFrozenProcessCluster();
        const staleSocket = cluster.frozen.connect({ sessionId: 'session-1', generationId: 'generation-1-old', generationVersion: undefined });
        cluster.surviving.connect({ sessionId: 'session-1', generationId: 'generation-1-new', generationVersion: undefined });
        const row = cluster.createSnapshotRow({ sessionId: 'session-1', generationId: 'generation-1-new' }, 'connect-on-surviving');

        const shutdown = await startLeaseLossShutdown(cluster.frozen);
        const framesAtFence = staleSocket.sent.length;

        await cluster.deliverFromSurvivingProcess(row);
        await shutdown.finishJoin();

        expect({
            framesAfterFence: staleSocket.sent.length - framesAtFence,
            staleSocketClosedWith: staleSocket.closedWith
        }).toEqual({
            framesAfterFence: 0,
            staleSocketClosedWith: { code: 1012, reason: 'rtc-topology-delivery-lease-lost' }
        });
    });

    it('delivers the session\'s rows to its replacement connection while the fenced process joins its queue work, whichever process dequeues them', async () => {
        const cluster = await createFrozenProcessCluster();
        const staleSocket = cluster.frozen.connect({ sessionId: 'session-1', generationId: 'generation-1-old', generationVersion: undefined });
        const reconnectedSocket = cluster.surviving.connect({ sessionId: 'session-1', generationId: 'generation-1-new', generationVersion: undefined });
        const session = { sessionId: 'session-1', generationId: 'generation-1-new' };

        const shutdown = await startLeaseLossShutdown(cluster.frozen);
        const framesAtFence = staleSocket.sent.length;
        // A row the surviving process commits and dequeues itself.
        await cluster.deliverFromSurvivingProcess(cluster.createSnapshotRow(session, 'connect-on-surviving'));
        // A row the frozen process's in-flight AppInbox work commits during the join, which its own WS outbox worker
        // dequeues before the join ends: it publishes the cluster notice before its local send finds no open socket.
        await cluster.deliverFromFrozenProcess(cluster.createSnapshotRow(session, 'committed-during-join'));
        await shutdown.finishJoin();

        expect({
            staleFramesAfterFence: staleSocket.sent.length - framesAtFence,
            reconnectedSocket: reconnectedSocket.sent.map(toNamedGenerations)
        }).toEqual({
            staleFramesAfterFence: 0,
            reconnectedSocket: [['session-1:generation-1-new'], ['session-1:generation-1-new']]
        });
    });
});

interface LeaseLossShutdown {
    /** Lets the queue work the shutdown is joining settle, then waits for the shutdown to finish. */
    finishJoin(): Promise<void>;
}

/** Starts the real lease-loss shutdown, whose queue-worker stop is still joining work, and waits past the fence. */
async function startLeaseLossShutdown(process: ClusterProcess): Promise<LeaseLossShutdown> {
    const healthFailure = Promise.withResolvers<never>();
    const inFlightQueueWork = Promise.withResolvers<void>();
    let socketsClosed = false;
    const shutdown = stopApiOnRtcTopologyDeliveryHealthFailure({
        healthFailure: healthFailure.promise,
        onHealthFailure: () => undefined,
        stopReceivingClusterNotices: () => process.stopReceivingClusterNotices(),
        // `InboxOutboxEngine.stop` joins the tasks it has in flight.
        stopQueueWorkers: () => inFlightQueueWork.promise,
        closeWebSockets: () => {
            process.socketServer.stopAcceptingConnections(1012, 'rtc-topology-delivery-lease-lost');
            socketsClosed = true;
        },
        stopBackgroundTasks: () => undefined,
        shutdownHttp: async () => undefined,
        onShutdownStepFailure: () => undefined
    });
    healthFailure.reject(new Error('the lease ran out by the process\'s own clock'));
    await expect.poll(() => socketsClosed).toBe(true);
    return {
        finishJoin: async () => {
            inFlightQueueWork.resolve();
            await shutdown;
        }
    };
}
