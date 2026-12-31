import { RtcTopologyDeliveryDatabaseUnreachableError } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { toError } from '@shared/resilience/to-error.ts';

/** The database cannot answer the steps that wait for it, and players need a server that is ready when it returns. */
const UNREACHABLE_DATABASE_STOP_DEADLINE_MS = 5_000;

export type RtcTopologyDeliveryShutdownStep =
    | 'health-report'
    | 'cluster-notices'
    | 'http'
    | 'websockets'
    | 'queue-workers'
    | 'background-tasks'
    | 'remaining-http';

interface StopApiAfterHealthFailureOptions {
    readonly healthFailure: Error;
    readonly onHealthFailure: (error: Error) => void;
    readonly stopReceivingClusterNotices: () => void;
    readonly stopQueueWorkers: () => void | Promise<void>;
    readonly closeWebSockets: () => void;
    readonly stopBackgroundTasks: () => void | Promise<void>;
    readonly shutdownHttp: () => Promise<void>;
    /** Closes the requests still open; the stop calls it once nothing in this process can complete them. */
    readonly closeRemainingHttp: () => Promise<void>;
    readonly onShutdownStepFailure: (
        step: RtcTopologyDeliveryShutdownStep,
        error: Error
    ) => void;
}

export function computeHealthStopDeadlineMs(healthFailure: Error, shutdownDeadlineMs: number): number {
    return healthFailure instanceof RtcTopologyDeliveryDatabaseUnreachableError
        ? Math.min(UNREACHABLE_DATABASE_STOP_DEADLINE_MS, shutdownDeadlineMs)
        : shutdownDeadlineMs;
}

/**
 * Stops receiving QueueBox cluster notices and closes the sockets before joining the queue work in flight, which may
 * still commit but then finds no open socket. A process that lost its lease needs that order; every health failure
 * gets it. A request that waits for a queued command cannot be answered once the workers and the database are gone, so
 * what is still open then is closed instead of waited for. A failed step is reported and the next one runs; the stop
 * then rejects with the names of the failed steps.
 */
export async function stopApiAfterHealthFailure(options: StopApiAfterHealthFailureOptions): Promise<void> {
    const failedSteps: RtcTopologyDeliveryShutdownStep[] = [];
    const runStep = async (
        step: RtcTopologyDeliveryShutdownStep,
        action: () => void | Promise<void>
    ): Promise<void> => {
        try {
            await action();
        }
        catch (error) {
            failedSteps.push(step);
            options.onShutdownStepFailure(step, toError(error));
        }
    };

    await runStep('health-report', () => options.onHealthFailure(options.healthFailure));
    await runStep('cluster-notices', options.stopReceivingClusterNotices);
    // Refuse new ticket requests before 1012 prompts reconnects. The HTTP
    // drain also waits for open sockets, so join it only after closing them.
    const drained = runStep('http', options.shutdownHttp);
    await runStep('websockets', options.closeWebSockets);
    await runStep('queue-workers', options.stopQueueWorkers);
    await runStep('background-tasks', options.stopBackgroundTasks);
    await runStep('remaining-http', options.closeRemainingHttp);
    await drained;
    if (failedSteps.length > 0) {
        throw new Error(`The stop after a health failure failed at: ${failedSteps.join(', ')}`);
    }
}
