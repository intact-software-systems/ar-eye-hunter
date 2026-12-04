import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundMessageRuntime,
    ALOutboundSettlementFact,
    ALVolatileOutboundRuntimeStores
} from '../al-outbound-message-runtime.ts';
import {
    AL_OUTBOUND_CANONICAL_HANDOFF_LIMIT,
    ALOutboundCanonicalHandoff
} from './al-outbound-canonical-handoff.ts';
import type { ALOutboundSendControls } from './al-outbound-send-controls.ts';
import { ALOutboundStoreLane } from './al-outbound-store-lane.ts';

export interface CreateALOutboundStoreLanesInput<TPrepared> {
    readonly dependencies: ALOutboundMessageRuntime.Dependencies<TPrepared>;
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
 * each memory lane sweeps its own expired rows under its own worker id.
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
    { dependencies, sendControls, settlements }: CreateALOutboundStoreLanesInput<TPrepared>
): ALOutboundStoreLane<TPrepared> {
    return new ALOutboundStoreLane({
        lane: 'durable',
        stores: dependencies,
        workerId: dependencies.effectWorkerId,
        dequeueTypes: dependencies.dequeue.types,
        durableWorkOwnership: dependencies.durableWorkOwnership,
        evictExpired: undefined,
        checkpoint: undefined,
        canonicalHandoff: new ALOutboundCanonicalHandoff({
            namespace: dependencies.admissionStore.namespace,
            limit: AL_OUTBOUND_CANONICAL_HANDOFF_LIMIT
        }),
        runtime: dependencies,
        sendControls,
        settlements: (fact) => settlements(fact, 'durable'),
        storedEndDiagnostics: dependencies.diagnostics
    });
}

function createVolatileLane<TPrepared>(
    { dependencies, sendControls, settlements }: CreateALOutboundStoreLanesInput<TPrepared>,
    stores: ALVolatileOutboundRuntimeStores<TPrepared>
): ALOutboundStoreLane<TPrepared> {
    return new ALOutboundStoreLane({
        lane: 'volatile',
        stores,
        workerId: `${dependencies.effectWorkerId}/volatile`,
        dequeueTypes: new Set<string>(),
        durableWorkOwnership: undefined,
        evictExpired: stores.evictExpired,
        checkpoint: undefined,
        canonicalHandoff: undefined,
        runtime: dependencies,
        sendControls,
        settlements: (fact) => settlements(fact, 'volatile'),
        storedEndDiagnostics: undefined
    });
}

/** Admits from memory in every runtime of the session; the pair's checkpoint was built under the connect's claim. */
function createCheckpointLane<TPrepared>(
    { dependencies, sendControls, settlements }: CreateALOutboundStoreLanesInput<TPrepared>,
    stores: ALCheckpointOutboundRuntimeStores<TPrepared>
): ALOutboundStoreLane<TPrepared> {
    return new ALOutboundStoreLane({
        lane: 'checkpoint',
        stores,
        workerId: `${dependencies.effectWorkerId}/checkpoint`,
        dequeueTypes: new Set<string>(),
        durableWorkOwnership: undefined,
        evictExpired: stores.evictExpired,
        checkpoint: stores.checkpoint,
        canonicalHandoff: undefined,
        runtime: dependencies,
        sendControls,
        settlements: (fact) => settlements(fact, 'checkpoint'),
        storedEndDiagnostics: undefined
    });
}
