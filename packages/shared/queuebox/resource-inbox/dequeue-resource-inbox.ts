import { DequeueController } from '../dequeue/dequeue-controller.ts';
import type { DequeueLaneFlight } from '../dequeue/dequeue-lane-flight.ts';
import type { FailedDequeueReleases } from '../dequeue/failed-dequeue-releases.ts';
import type { QueueBoxResourceEntryRepository, ResourceInboxClaimOrder } from '../queue-box-types.ts';
import type { Key, ResourceEntry } from '../ResourceEntry.ts';
import {
    createDefaultResourceInboxDequeuer,
    type DequeueResourceEntryOptions
} from './create-default-resource-inbox-dequeuer.ts';
import { isNotReadyException } from './not-ready-exception.ts';
import type {
    ResourceInboxAttempt,
    ResourceInboxAttemptTelemetry
} from './resource-inbox-attempt-telemetry.ts';
import {
    ResourceInboxHandlerRetryableConflict,
    type ResourceInboxHandlerOutcome
} from './resource-inbox-handler-outcome.ts';
import type { ResourceInboxResilience } from './resource-inbox-resilience.ts';

/**
 * Told when a pass claims an entry, and when the entry's handler starts and settles, whatever its outcome; the owner
 * measures around them. With a standing flight the handler may start and settle after the claiming pass returned.
 */
export interface ResourceInboxDequeueObserver {
    onEntryClaimed(attempt: ResourceInboxAttempt): void;
    onHandlerStarted(attempt: ResourceInboxAttempt): void;
    onHandlerFinished(attempt: ResourceInboxAttempt): void;
}

export interface ResourceInboxDequeueInput {
    readonly qbox: QueueBoxResourceEntryRepository;
    readonly typesToDequeue: Set<string>;
    readonly resilience: ResourceInboxResilience;
    readonly newLaneClaimOrder: ResourceInboxClaimOrder;
    readonly onDequeuedDo: (
        entry: ResourceEntry,
        attemptTelemetry: ResourceInboxAttemptTelemetry
    ) => Promise<void | ResourceInboxHandlerOutcome>;
    readonly options: DequeueResourceEntryOptions;
    readonly readLaneBudgets?: DequeueController.ReadLaneBudgets;
    /** The probe that preceded this pass; without one every lane is offered a reservation. */
    readonly workAdvertisement?: DequeueController.WorkAdvertisement;
    readonly handlerObserver?: ResourceInboxDequeueObserver;
    /** Absent, the pass drains what it claims before it resolves. */
    readonly standingFlight?: DequeueLaneFlight<Key, ResourceInboxAttempt, ResourceInboxHandlerOutcome | undefined>;
    /** Absent, a row whose release failed waits until its claim lapses. */
    readonly failedReleases?: FailedDequeueReleases<Key, ResourceInboxAttempt>;
}

/**
 * Resolves with the number of entries this invocation's compute lanes claimed, whatever each handler's outcome;
 * a claim retried within the same invocation counts again. The breaker hears each entry's verdict when it is
 * released, which with a standing flight may be after the invocation resolved.
 */
export async function dequeueResourceInbox(input: ResourceInboxDequeueInput): Promise<number> {
    const { typesToDequeue, resilience, onDequeuedDo, handlerObserver } = input;
    if (resilience.isNotAllowedThroughToDequeue()) {
        console.warn(
            'Dequeue blocked by an open circuit',
            [...typesToDequeue],
            resilience.circuitBreaker.state.get()
        );
        return 0;
    }

    let claimedCount = 0;
    const dequeuer = createDefaultResourceInboxDequeuer<ResourceInboxHandlerOutcome | undefined>({
        repository: input.qbox,
        typesToDequeue: () => typesToDequeue,
        newLaneClaimOrder: input.newLaneClaimOrder,
        maxToReserve: () => DequeueController.DEFAULT_MAX_NUM_TO_RESERVE,
        maxNumToDequeue: DequeueController.DRAINING_LANE_CLAIMS_PER_PASS,
        readLaneBudgets: input.readLaneBudgets,
        workAdvertisement: input.workAdvertisement,
        resilience,
        options: input.options,
        standingFlight: input.standingFlight,
        failedReleases: input.failedReleases
    });
    await withDequeueOutcomeListeners(dequeuer, input, (claimed) => {
        claimedCount += claimed;
    }).dequeueForCompute(async (_key, attempt) => {
        handlerObserver?.onHandlerStarted(attempt);
        try {
            return (await onDequeuedDo(attempt.entry, attempt.telemetry)) ?? undefined;
        }
        finally {
            handlerObserver?.onHandlerFinished(attempt);
        }
    });
    return claimedCount;
}

/**
 * Counts each pass's claims and tells the observer of every claimed entry, and gives the breaker each released
 * batch's verdict: a failure of the server fails it, and any entry completed as other than a conflict succeeds it.
 */
function withDequeueOutcomeListeners(
    dequeuer: DequeueController<Key, ResourceInboxAttempt, ResourceInboxHandlerOutcome | undefined>,
    input: ResourceInboxDequeueInput,
    onClaimedCount: (claimed: number) => void
): DequeueController<Key, ResourceInboxAttempt, ResourceInboxHandlerOutcome | undefined> {
    const { resilience, handlerObserver } = input;
    return dequeuer
        .onClaimedEntries((claimed) => {
            onClaimedCount(claimed.size);
            for (const attempt of claimed.values()) {
                handlerObserver?.onEntryClaimed(attempt);
            }
        })
        .onFailedEntries((failures) => {
            if ([...failures.values()].some((failure) => isServerDequeueFailure(failure.exception, input))) {
                resilience.failure();
            }
        })
        .onCompletedEntries((completed) => {
            // A typed rejection is a completed entry: the queue worked, so it is a resilience success. A conflict
            // value is redelivered, neither a success nor an operational failure.
            if (
                [...completed.values()].some((success) =>
                    !(success.computedValue instanceof ResourceInboxHandlerRetryableConflict)
                )
            ) {
                resilience.success();
            }
        });
}

/** Not-ready and an expected conflict say nothing about the server; any other failure is the resilience's to judge. */
function isServerDequeueFailure(
    exception: Error,
    { options, resilience }: Pick<ResourceInboxDequeueInput, 'options' | 'resilience'>
): boolean {
    return !isNotReadyException(exception) &&
        !(options.isRetryableConflict?.(exception) ?? false) &&
        resilience.isServerFailure(exception);
}
