export type RtcTopologyDeliveryShutdownStep =
    | 'health-report'
    | 'cluster-notices'
    | 'queue-workers'
    | 'websockets'
    | 'background-tasks'
    | 'http';

interface RtcTopologyDeliveryHealthShutdownOptions {
    readonly healthFailure: Promise<never>;
    readonly onHealthFailure: (error: Error) => void;
    /**
     * Drops each QueueBox cluster notice that arrives from now on; one already received runs on. The live WS notice and
     * AppInbox completion-notice subscriptions are not stopped.
     */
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
    await stopFencedApiProcess(options, healthError);
}

/**
 * After its fence a process stops receiving QueueBox cluster notices and closes its sockets before it joins the queue
 * work in flight, which may still commit but then finds no open socket. A failed close is logged and the join goes on.
 */
async function stopFencedApiProcess(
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
