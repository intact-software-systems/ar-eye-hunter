import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundMessageRuntime,
    ALOutboundSettlementEmitter,
    ALOutboundSettlementFact,
    ALVolatileOutboundRuntimeStores
} from '../al-outbound-message-runtime.ts';
import type { ALOutboundResumedFallbackWatch } from '../fallback-carrier/al-outbound-resumed-fallback-watch.ts';
import {
    AL_OUTBOUND_CANONICAL_HANDOFF_LIMIT,
    ALOutboundCanonicalHandoff
} from './al-outbound-canonical-handoff.ts';
import {
    createDefaultALOutboundHeldSendDeadlines,
    type ALOutboundHeldSendDeadlines
} from './al-outbound-held-send-deadlines.ts';
import type { ALOutboundSendControls } from './al-outbound-send-controls.ts';
import { ALOutboundStoreLane } from './al-outbound-store-lane.ts';

export interface CreateALOutboundStoreLanesInput<TPrepared> {
    readonly dependencies: ALOutboundMessageRuntime.Dependencies<TPrepared>;
    /** The holds the durable and checkpoint lanes' work follows until the resumed sends' first watch has run. */
    readonly resumedFallbacks: ALOutboundResumedFallbackWatch;
    readonly sendControls: ALOutboundSendControls;
    readonly settlements: (fact: ALOutboundSettlementFact, lane: ALStoreDurability) => void;
}

/** The store lanes one outbound runtime routes its admissions to; a runtime without a memory pair has no such lane. */
export interface ALOutboundStoreLanes<TPrepared> {
    readonly durable: ALOutboundStoreLane<TPrepared>;
    readonly volatile: ALOutboundStoreLane<TPrepared> | undefined;
    readonly checkpoint: ALOutboundStoreLane<TPrepared> | undefined;
}

/**
 * Only the durable lane admits foreign dequeue rows, follows the session's work ownership and hands canonicals over;
 * each memory lane sweeps its own expired rows under its own worker id. Every lane watches the deadlines of the sends
 * it released held, except a durable lane whose rows another process claims too.
 */
export function createALOutboundStoreLanes<TPrepared>(
    input: CreateALOutboundStoreLanesInput<TPrepared>
): ALOutboundStoreLanes<TPrepared> {
    const { volatileStores, checkpointStores } = input.dependencies;
    return {
        durable: createDurableLane(input),
        volatile: volatileStores === undefined ? undefined : createVolatileLane(input, volatileStores),
        checkpoint: checkpointStores === undefined ? undefined : createCheckpointLane(input, checkpointStores)
    };
}

function createDurableLane<TPrepared>(
    input: CreateALOutboundStoreLanesInput<TPrepared>
): ALOutboundStoreLane<TPrepared> {
    const { dependencies, sendControls } = input;
    const { settlements, heldSendDeadlines } = createLaneSettlements(input, 'durable', !dependencies.sharesDurableWork);
    return new ALOutboundStoreLane({
        lane: 'durable',
        stores: dependencies,
        workerId: dependencies.effectWorkerId,
        dequeueTypes: dependencies.dequeue.types,
        durableWorkOwnership: input.resumedFallbacks.laneOwnership,
        workHold: undefined,
        evictExpired: undefined,
        checkpoint: undefined,
        canonicalHandoff: new ALOutboundCanonicalHandoff({
            namespace: dependencies.admissionStore.namespace,
            limit: AL_OUTBOUND_CANONICAL_HANDOFF_LIMIT
        }),
        runtime: dependencies,
        sendControls,
        settlements,
        storedEndDiagnostics: dependencies.diagnostics,
        heldSendDeadlines
    });
}

function createVolatileLane<TPrepared>(
    input: CreateALOutboundStoreLanesInput<TPrepared>,
    stores: ALVolatileOutboundRuntimeStores<TPrepared>
): ALOutboundStoreLane<TPrepared> {
    const { dependencies, sendControls } = input;
    const { settlements, heldSendDeadlines } = createLaneSettlements(input, 'volatile', true);
    return new ALOutboundStoreLane({
        lane: 'volatile',
        stores,
        workerId: `${dependencies.effectWorkerId}/volatile`,
        dequeueTypes: new Set<string>(),
        durableWorkOwnership: undefined,
        workHold: undefined,
        evictExpired: stores.evictExpired,
        checkpoint: undefined,
        canonicalHandoff: undefined,
        runtime: dependencies,
        sendControls,
        settlements,
        storedEndDiagnostics: undefined,
        heldSendDeadlines
    });
}

/** Admits from memory in every runtime of the session; the pair's checkpoint was built under the connect's claim. */
function createCheckpointLane<TPrepared>(
    input: CreateALOutboundStoreLanesInput<TPrepared>,
    stores: ALCheckpointOutboundRuntimeStores<TPrepared>
): ALOutboundStoreLane<TPrepared> {
    const { dependencies, sendControls } = input;
    const { settlements, heldSendDeadlines } = createLaneSettlements(input, 'checkpoint', true);
    return new ALOutboundStoreLane({
        lane: 'checkpoint',
        stores,
        workerId: `${dependencies.effectWorkerId}/checkpoint`,
        dequeueTypes: new Set<string>(),
        durableWorkOwnership: undefined,
        workHold: input.resumedFallbacks.checkpointHold,
        evictExpired: stores.evictExpired,
        checkpoint: stores.checkpoint,
        canonicalHandoff: undefined,
        runtime: dependencies,
        sendControls,
        settlements,
        storedEndDiagnostics: undefined,
        heldSendDeadlines
    });
}

interface ALOutboundLaneSettlements {
    readonly settlements: ALOutboundSettlementEmitter;
    readonly heldSendDeadlines: ALOutboundHeldSendDeadlines | undefined;
}

/**
 * The lane's emitter, stamped with the lane, and its watch. The watch states through the stamped emitter, and the lane
 * states through one that also shows the watch each fact, so an `expired` the lane states for a watched row gets its
 * diagnostic.
 */
function createLaneSettlements<TPrepared>(
    { dependencies, sendControls, settlements }: CreateALOutboundStoreLanesInput<TPrepared>,
    lane: ALStoreDurability,
    watchesHeldSends: boolean
): ALOutboundLaneSettlements {
    const stamped: ALOutboundSettlementEmitter = (fact) => settlements(fact, lane);
    if (!watchesHeldSends) {
        return { settlements: stamped, heldSendDeadlines: undefined };
    }
    const heldSendDeadlines = createDefaultALOutboundHeldSendDeadlines({
        lane,
        workClock: dependencies.workClock,
        sendControls,
        settlements: stamped,
        diagnostics: dependencies.diagnostics
    });
    return {
        settlements: (fact) => {
            stamped(fact);
            heldSendDeadlines.recordSettlement(fact);
        },
        heldSendDeadlines
    };
}
