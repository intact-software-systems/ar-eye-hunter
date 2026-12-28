import { Temporal } from '@js-temporal/polyfill';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import type { DequeueController } from '@shared/queuebox/dequeue/dequeue-controller.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import type { ResourceInboxAttemptReleaseTelemetry } from '@shared/queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import type { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { RTC_TOPOLOGY_OUTBOX_TYPE } from '@shared/queuebox/rtc-topology-work-entry-contract.ts';
import type { OnQueuedMessageCallback } from '@shared/services/queue-message-callbacks.ts';

import type { QueueBoxUtilities } from './queue-box-utilities.ts';
import { QueueMessageReader } from './queue-message-reader.ts';

const UNDECODED_OUTBOX_ROW_TYPE = 'undecoded';

export class OutboxQueueReader {
    public static readonly OUTBOX_ENQUEUE_TYPE = EnqueuedType.APP_OUTBOX;
    public static readonly OUTBOX_DEQUEUE_TYPES = new Set<string>([
        this.OUTBOX_ENQUEUE_TYPE
    ]);

    private readonly reader: QueueMessageReader;
    private readonly exhaustedRowCountByType = new LatestRepository<string, number>();

    public readonly outbox: QueueBoxResourceEntryRepository;

    constructor(
        outbox: QueueBoxResourceEntryRepository,
        creationNow: QueueBoxUtilities.CreationClock = Temporal.Now.instant
    ) {
        this.outbox = outbox;
        this.reader = new QueueMessageReader(outbox, {
            enqueueType: OutboxQueueReader.OUTBOX_ENQUEUE_TYPE,
            creationNow,
            dequeueOptions: { onAttemptReleaseTelemetry: (release) => this.recordExhaustedRow(release) }
        });
        this.reader.registerTopics([]);
    }

    /** A handler may answer a typed outcome, such as a retryable conflict with its own retry delay. */
    onOutboxMessageDo(type: string, callback: OnQueuedMessageCallback, topics: readonly string[]): this {
        this.reader.registerTopics(topics);
        this.reader.onMessageDo(type, callback);
        return this;
    }

    removeOutboxMessageCallback(type: string): boolean {
        return this.reader.removeMessageCallback(type);
    }

    /** The rows that exhausted their attempts in this process since it started, by the type of work they carry. */
    getExhaustedRowCounts(): Readonly<Record<string, number>> {
        return Object.fromEntries(
            [...this.exhaustedRowCountByType.keys()].map((type) => [type, this.exhaustedRowCountByType.get(type)])
        );
    }

    async enqueueIfAbsent(message: ALMessage): Promise<ResourceEntry> {
        return await this.reader.enqueueIfAbsent(message);
    }

    /** When a row whose release failed is released again at the earliest; undefined while there is none. */
    getNextReleaseTryAtMs(): number | undefined {
        return this.reader.failedReleases.getNextTryAtMs();
    }

    async tryFailedReleasesAgain(): Promise<boolean> {
        return await this.reader.failedReleases.tryAgain();
    }

    onDequeuePassDo(observer: QueueMessageReader.DequeuePassObserver): void {
        this.reader.onDequeuePassDo(observer);
    }

    /** One storage read naming the lanes the next pass may claim from; the engine's work probe for this queue. */
    async readWorkAdvertisement(
        typesToDequeue: Set<string>,
        resilience: ResourceInboxResilience
    ): Promise<DequeueController.WorkAdvertisement> {
        return await this.reader.readWorkAdvertisement(typesToDequeue, resilience);
    }

    /** Resolves with the number of entries this invocation claimed; a preceding probe limits the lanes it offers. */
    async dequeueOutbox(
        typesToDequeue: Set<string>,
        resilience: ResourceInboxResilience,
        workAdvertisement?: DequeueController.WorkAdvertisement
    ): Promise<number> {
        return await this.reader.dequeue({
            typesToDequeue,
            resilience,
            newLaneClaimOrder: 'queue',
            readLaneBudgets: undefined,
            workAdvertisement,
            standingFlight: undefined
        });
    }

    /** A retryable failure released `FAILED` spent its last attempt: no later attempt runs the row's work. */
    private recordExhaustedRow(release: ResourceInboxAttemptReleaseTelemetry): void {
        if (release.classification !== 'retryable' || release.status !== EntityStatus.FAILED) {
            return;
        }
        const type = toOutboxRowType(release);
        this.exhaustedRowCountByType.set(type, this.exhaustedRowCountByType.getOrElse(type, 0) + 1);
        console.warn('Outbox row exhausted its attempts', { type, queue: release.type, attempts: release.attempt });
    }
}

/** An RTC topology row's topic fixes its type; any other row exhausts only after its envelope decoded for dispatch. */
function toOutboxRowType(release: ResourceInboxAttemptReleaseTelemetry): string {
    if (QueueMessageReader.isRtcTopologyWorkRow(release.type, release.key)) {
        return RTC_TOPOLOGY_OUTBOX_TYPE;
    }
    return decodeALMessage(release.resource).fold(() => UNDECODED_OUTBOX_ROW_TYPE, (message) => message.payload.typeId);
}
