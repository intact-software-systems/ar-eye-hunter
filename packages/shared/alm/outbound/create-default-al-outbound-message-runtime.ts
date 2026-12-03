import { Temporal } from '@js-temporal/polyfill';

import { InMemoryQueueBox } from '../../queuebox/in-memory-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '../../queuebox/queue-box-types.ts';
import { ResourceInboxResilience } from '../../queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '../../resilience/circuit-breaker.ts';
import { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '../al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '../al-runtime-stores.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK, type ALDurableWorkOwnership } from '../work/al-durable-work-ownership.ts';
import type { ALOutboundPreparedMessageDecoder } from './admission/al-outbound-admission-store.ts';
import type { ALOrderedTrackRate } from './admission/sequencing/al-ordered-track-rate.ts';
import {
    ALOutboundMessageRuntime,
    type ALCheckpointOutboundRuntimeStores,
    type ALOutboundRuntimeStores,
    type ALVolatileOutboundRuntimeStores
} from './al-outbound-message-runtime.ts';

export interface DefaultALOutboundRuntimeResourceInput<TPrepared> {
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly stores?: ALOutboundRuntimeStores<TPrepared>;
    /** The memory pair a browser carrier routes volatile admissions to; a server keeps one backend. */
    readonly volatileStores?: ALVolatileOutboundRuntimeStores<TPrepared>;
    /** The memory pair a browser carrier routes checkpointed admissions to; absent, they go to `stores`. */
    readonly checkpointStores?: ALCheckpointOutboundRuntimeStores<TPrepared>;
    /** The browser session's per-track rate a carrier charges its own ordered sends to; absent, nothing is charged. */
    readonly orderedTrackRate?: ALOrderedTrackRate;
    readonly canonicalQueue?: QueueBoxResourceEntryRepository;
    readonly nowMs?: () => number;
    readonly workNowMs?: () => number;
    readonly random?: () => number;
    readonly queueEngine?: InboxOutboxEngine;
    /** The browser's per-connect session claim; absent, the runtime owns its durable work. */
    readonly durableWorkOwnership?: ALDurableWorkOwnership;
}

export interface CreateDefaultALOutboundMessageRuntimeDependencies<TPrepared>
    extends
        Omit<DefaultALOutboundRuntimeResourceInput<TPrepared>, 'decodePrepared'>,
        Pick<
            ALOutboundMessageRuntime.Dependencies<TPrepared>,
            | 'carrier'
            | 'recipientAuthentication'
            | 'toOutboxEntry'
            | 'readMessageFromEntry'
            | 'planOutgoingMessage'
            | 'sendPreparedMessage'
            | 'decodePreparedMessage'
        >,
        Partial<
            Pick<
                ALOutboundMessageRuntime.Dependencies<TPrepared>,
                | 'planDequeuedMessage'
                | 'afterDequeueAdmission'
                | 'planRepairMessage'
                | 'hopPeerIds'
                | 'diagnostics'
                | 'dequeueTiming'
                | 'readDequeueAuthority'
                | 'settlements'
                | 'signAdmittedMessage'
                | 'readPendingAdmissionAuthority'
                | 'isRelayForward'
            >
        > {
    readonly outbox: QueueBoxResourceEntryRepository;
    readonly dequeue?: ALOutboundMessageRuntime.DequeueSource;
}

const DEQUEUE_CIRCUIT_OPEN_MS = 10_000;
const DEQUEUE_MAX_CONSECUTIVE_FAILURES = 10;

/** The dequeue-admission resilience a composition without its own shared breaker gets. */
export function createDefaultALOutboundDequeueResilience(): ResourceInboxResilience {
    const duration = Temporal.Duration.from({ milliseconds: DEQUEUE_CIRCUIT_OPEN_MS });
    return ResourceInboxResilience.createDefault(
        new CircuitBreakerPolicy(
            DEQUEUE_MAX_CONSECUTIVE_FAILURES,
            duration,
            duration,
            duration
        )
    );
}

export function createDefaultALOutboundMessageRuntime<TPrepared>(
    dependencies: CreateDefaultALOutboundMessageRuntimeDependencies<TPrepared>
): ALOutboundMessageRuntime<TPrepared> {
    return new ALOutboundMessageRuntime({
        ...dependencies,
        ...createDefaultALOutboundRuntimeResources({
            ...dependencies,
            decodePrepared: dependencies.decodePreparedMessage,
            canonicalQueue: dependencies.outbox
        }),
        dequeue: dependencies.dequeue ??
            { types: new Set<string>(), resilience: createDefaultALOutboundDequeueResilience() },
        planDequeuedMessage: dependencies.planDequeuedMessage ?? dependencies.planOutgoingMessage,
        afterDequeueAdmission: dependencies.afterDequeueAdmission,
        planRepairMessage: dependencies.planRepairMessage,
        hopPeerIds: dependencies.hopPeerIds,
        recipientAuthentication: dependencies.recipientAuthentication,
        diagnostics: dependencies.diagnostics,
        dequeueTiming: dependencies.dequeueTiming,
        readDequeueAuthority: dependencies.readDequeueAuthority,
        settlements: dependencies.settlements
    });
}

export function createDefaultALOutboundRuntimeResources<TPrepared>(
    input: DefaultALOutboundRuntimeResourceInput<TPrepared>
): ALOutboundMessageRuntime.Resources<TPrepared> {
    if (!input.stores && input.canonicalQueue && !(input.canonicalQueue instanceof InMemoryQueueBox)) {
        throw new TypeError('Persistent outbound QueueBox requires its coordinated admission store');
    }
    const nowMs = input.nowMs ?? Date.now;
    const workNowMs = input.workNowMs ?? nowMs;
    const stores = input.stores ?? createDefaultInMemoryALOutboundRuntimeStores({
        nowMs,
        decodePrepared: input.decodePrepared,
        outboundBackend: new InMemoryAdmissionBackend(
            createInMemoryALAdmissionState(
                input.canonicalQueue instanceof InMemoryQueueBox
                    ? input.canonicalQueue
                    : new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(workNowMs()))
            ),
            nowMs
        )
    });
    return {
        admissionStore: stores.admissionStore,
        workQueue: stores.workQueue,
        storageResets: stores.storageResets,
        storageHealth: stores.storageHealth,
        storageRecovery: stores.storageRecovery,
        volatileStores: input.volatileStores,
        checkpointStores: input.checkpointStores,
        orderedTrackRate: input.orderedTrackRate,
        effectWorkerId: `al-outbound:${crypto.randomUUID()}`,
        clock: { nowMs },
        workClock: { nowMs: workNowMs },
        random: input.random ?? Math.random,
        queueEngine: input.queueEngine ?? new InboxOutboxEngine(),
        ownsQueueEngine: input.queueEngine === undefined,
        durableWorkOwnership: input.durableWorkOwnership ?? ALWAYS_OWNED_AL_DURABLE_WORK
    };
}
