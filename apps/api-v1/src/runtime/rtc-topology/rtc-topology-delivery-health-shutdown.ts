export type RtcTopologyDeliveryShutdownStep =
    | 'health-report'
    | 'cluster-notices'
    | 'http'
    | 'websockets'
    | 'queue-workers'
    | 'background-tasks';

interface RtcTopologyDeliveryHealthShutdownOptions {
    readonly healthFailure: Promise<never>;
    readonly onHealthFailure: (error: Error) => void;
    readonly stopReceivingClusterNotices: () => void;
    readonly stopQueueWorkers: () => void | Promise<void>;
    readonly closeWebSockets: () => void;
    readonly stopBackgroundTasks: () => void | Promise<void>;
    readonly shutdownHttp: () => Promise<void>;
    readonly onShutdownStepFailure: (
        step: RtcTopologyDeliveryShutdownStep,
        error: Error
    ) => void;
}

export async function stopApiOnRtcTopologyDeliveryHealthFailure(
    options: RtcTopologyDeliveryHealthShutdownOptions
): Promise<void> {
    let healthError: Error;
    try {
        await options.healthFailure;
        return;
    }
    catch (error) {
        healthError = error instanceof Error
            ? error
            : new Error('RTC topology delivery health failed', { cause: error });
    }
    await stopApiAfterHealthFailure(options, healthError);
}

/**
 * Stops receiving QueueBox cluster notices and closes the sockets before joining the queue work in flight, which may
 * still commit but then finds no open socket. A process that lost its lease needs that order; every health failure
 * gets it. A failed step is reported and the next one runs.
 */
async function stopApiAfterHealthFailure(
    options: RtcTopologyDeliveryHealthShutdownOptions,
    healthError: Error
): Promise<void> {
    await runShutdownStep(
        'health-report',
        () => options.onHealthFailure(healthError),
        options.onShutdownStepFailure
    );
    await runShutdownStep(
        'cluster-notices',
        options.stopReceivingClusterNotices,
        options.onShutdownStepFailure
    );
    // Refuse new ticket requests before 1012 prompts reconnects. The HTTP
    // drain also waits for open sockets, so join it only after closing them.
    const drained = runShutdownStep(
        'http',
        options.shutdownHttp,
        options.onShutdownStepFailure
    );
    await runShutdownStep(
        'websockets',
        options.closeWebSockets,
        options.onShutdownStepFailure
    );
    await runShutdownStep(
        'queue-workers',
        options.stopQueueWorkers,
        options.onShutdownStepFailure
    );
    await runShutdownStep(
        'background-tasks',
        options.stopBackgroundTasks,
        options.onShutdownStepFailure
    );
    await drained;
}

async function runShutdownStep(
    step: RtcTopologyDeliveryShutdownStep,
    action: () => void | Promise<void>,
    onFailure: RtcTopologyDeliveryHealthShutdownOptions['onShutdownStepFailure']
): Promise<void> {
    try {
        await action();
    }
    catch (error) {
        onFailure(
            step,
            error instanceof Error
                ? error
                : new Error(`RTC topology delivery shutdown step ${step} failed`, { cause: error })
        );
    }
}
