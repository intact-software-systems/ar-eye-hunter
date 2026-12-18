import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { createDefaultBackgroundTimers, type Timers } from '../../resilience/timers.ts';
import { InboxOutboxEngine } from '../../services/inbox-outbox-engine.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '../al-runtime-stores.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK, type ALDurableWorkOwnership } from '../work/al-durable-work-ownership.ts';
import type {
    ALInboundMessageRuntime,
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from './al-inbound-message-runtime.ts';

export interface DefaultALInboundRuntimeResourceInput {
    readonly selfPeerId: string;
    readonly nowMs?: () => number;
    readonly workNowMs?: () => number;
    /** Absent, the background timers on `nowMs`. */
    readonly timers?: Timers;
    readonly random?: () => number;
    readonly newControlId?: () => string;
    readonly toInboxEntry: (msg: ALMessage) => ResourceEntry;
    readonly stores?: ALInboundRuntimeStores;
    /** Absent keeps one backend for every message, as a standalone runtime and a server relaying to other instances do. */
    readonly volatileStores?: ALVolatileInboundRuntimeStores;
    readonly queueEngine?: InboxOutboxEngine;
    /** The browser's per-connect session claim; absent, the runtime owns its durable work. */
    readonly durableWorkOwnership?: ALDurableWorkOwnership;
}

export function createDefaultALInboundRuntimeResources(
    input: DefaultALInboundRuntimeResourceInput
): ALInboundMessageRuntime.Resources {
    const nowMs = input.nowMs ?? Date.now;
    const workNowMs = input.workNowMs ?? nowMs;
    const newControlId = input.newControlId ?? crypto.randomUUID.bind(crypto);
    const stores = input.stores ?? createDefaultInMemoryALInboundRuntimeStores({ nowMs, workNowMs });
    return {
        admissionStore: stores.admissionStore,
        workQueue: stores.workQueue,
        storageHealth: stores.storageHealth,
        createStorageRecovery: stores.createStorageRecovery,
        volatileStores: input.volatileStores,
        effectWorkerId: `al-inbound:${crypto.randomUUID()}`,
        effectPreparation: {
            newControlId,
            selfPeerId: input.selfPeerId,
            createInboxEntry: input.toInboxEntry
        },
        clock: { nowMs },
        timers: input.timers ?? { nowMs, schedule: createDefaultBackgroundTimers().schedule },
        workClock: { nowMs: workNowMs },
        random: input.random ?? Math.random,
        queueEngine: input.queueEngine ?? new InboxOutboxEngine(),
        ownsQueueEngine: input.queueEngine === undefined,
        durableWorkOwnership: input.durableWorkOwnership ?? ALWAYS_OWNED_AL_DURABLE_WORK
    };
}
