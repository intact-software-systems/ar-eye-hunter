import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestRecord
} from '../../rallar-black-box-test-contracts.ts';

import {
    EXPIRY_TTL_MS,
    MINIMUM_POST_EXPIRY_OBSERVATION_MS,
    RESPONSE_MARGIN_MS
} from './alm-conformance-budgets.ts';
import {
    toAlmConformanceCellParts,
    type AlmCellPartsByRole,
    type AlmConformanceCellParts,
    type AlmConformanceCellPartsInput
} from './alm-conformance-cell-parts.ts';
import { FAULT_TIMEOUT_MS } from './alm-conformance-fault-commands.ts';
import type { AlmConformanceReceiptRoles } from './alm-conformance-receipt-commands.ts';
import type { AlmConformanceRole } from './alm-conformance-roles.ts';
import type {
    AlmCellResettle,
    AlmConformanceCellRoom,
    AlmConformanceContinuationDefinition,
    AlmConformanceEitherEndRead,
    AlmConformanceLaneFamily,
    AlmConformanceMessages,
    AlmConformanceOwnerEnd,
    AlmConformanceRecipeGate,
    AlmConformanceRelayedLoss,
    AlmConformanceRoomTopology,
    AlmConformanceScenarioDefinition,
    AlmConformanceScenarioId,
    AlmConformanceStepInput,
    AlmConformanceTag,
    CreateAlmConformanceRecipesInput
} from './alm-conformance-scenario-definition.ts';
import { toStatsCommand } from './alm-conformance-session-commands.ts';
import {
    toCommandId,
    toRoomRef,
    toSendHandleId
} from './alm-conformance-step-identities.ts';
import { toAlmRecipeRunExtensionMetadata } from './alm-recipe-run-extension.ts';
import type { AlmReloadCheckpoint } from './alm-reload-pair.ts';
import { toAlmCellCommandPrefix } from './cell/to-alm-cell-command-prefix.ts';
import { computeAlmCellResettlesBudgetMs } from './cell/to-alm-cell-resettled-rest.ts';
import { toAlmCellSettledBody } from './cell/to-alm-cell-settled-body.ts';
import { isAlmCellSkipGuarded } from './cell/to-alm-cell-skip-guard.ts';
import { toCellHistoryMarkedCommands } from './cell/to-cell-history-marked-commands.ts';
import { resolveAlmConformancePrincipals } from './resolve-alm-conformance-principals.ts';
import { fixedListDelivery } from './scenarios/audiences/fixed-list-delivery.ts';
import { principalDelivery } from './scenarios/audiences/principal-delivery.ts';
import { roomLessUnicastReceipt } from './scenarios/audiences/room-less-unicast-receipt.ts';
import { worldRouting } from './scenarios/audiences/world-routing.ts';
import { boundedRejection } from './scenarios/bounded-rejection.ts';
import { serverCommandRefusedAtCall } from './scenarios/call-refusal/server-command-refused-at-call.ts';
import { claimExpiresReclaims } from './scenarios/claim/claim-expires-reclaims.ts';
import { claimFirstWins } from './scenarios/claim/claim-first-wins.ts';
import { claimRefusedOnRtc } from './scenarios/claim/claim-refused-on-rtc.ts';
import { backpressureDeferred } from './scenarios/congestion/backpressure-deferred.ts';
import { backpressureHandsOver } from './scenarios/congestion/backpressure-hands-over.ts';
import { backpressureRefused } from './scenarios/congestion/backpressure-refused.ts';
import { crossCarrierDuplicate } from './scenarios/cross-carrier-duplicate.ts';
import { deadlineExpiry } from './scenarios/deadline-expiry.ts';
import { deliveryBaseline } from './scenarios/delivery-baseline.ts';
import { deliveryLifecycle } from './scenarios/delivery-lifecycle.ts';
import { deliveryReload } from './scenarios/delivery-reload.ts';
import { durableOptIn } from './scenarios/durable-opt-in.ts';
import { durableTakeover } from './scenarios/durable-takeover.ts';
import { edgeOrderAudiences } from './scenarios/edge-order/edge-order-audiences.ts';
import { edgeOrderLateJoin } from './scenarios/edge-order/edge-order-late-join.ts';
import { edgeOrderLiveStream } from './scenarios/edge-order/edge-order-live-stream.ts';
import { edgeOrderLossStream } from './scenarios/edge-order/edge-order-loss-stream.ts';
import { edgeOrderReload } from './scenarios/edge-order/edge-order-reload.ts';
import { edgeOrderJitterStream, edgeOrderStream } from './scenarios/edge-order/edge-order-stream.ts';
import { edgeOrderSupersedence } from './scenarios/edge-order/edge-order-supersedence.ts';
import { edgeOrderUnretriedLossStream } from './scenarios/edge-order/edge-order-unretried-loss-stream.ts';
import { bufferedTrackDrains } from './scenarios/fairness/buffered-track-drains.ts';
import { churnBoundedTracks } from './scenarios/fairness/churn-bounded-tracks.ts';
import { ownShareUnderInbound } from './scenarios/fairness/own-share-under-inbound.ts';
import { fallbackWithinDeadline } from './scenarios/fallback-within-deadline.ts';
import { lostStreamStartBounded } from './scenarios/fault-streams/lost-stream-start-bounded.ts';
import { lostStreamStart } from './scenarios/fault-streams/lost-stream-start.ts';
import { seededJitterStream } from './scenarios/fault-streams/seeded-jitter-stream.ts';
import { seededLossStream } from './scenarios/fault-streams/seeded-loss-stream.ts';
import { seededLossUnreceiptedStream } from './scenarios/fault-streams/seeded-loss-unreceipted-stream.ts';
import { grantedRtcDelivered } from './scenarios/granted-rtc/granted-rtc-delivered.ts';
import { grantedRtcEdgeOrderStream } from './scenarios/granted-rtc/granted-rtc-edge-order-stream.ts';
import { grantedRtcForgedSender } from './scenarios/granted-rtc/granted-rtc-forged-sender.ts';
import { grantedRtcListDelivered } from './scenarios/granted-rtc/granted-rtc-list-delivered.ts';
import { grantedRtcListLaneRoles } from './scenarios/granted-rtc/granted-rtc-list-lane-roles.ts';
import { grantedRtcListNonHolder } from './scenarios/granted-rtc/granted-rtc-list-non-holder.ts';
import { grantedRtcMissingProof } from './scenarios/granted-rtc/granted-rtc-missing-proof.ts';
import { grantedRtcNotSubscribed } from './scenarios/granted-rtc/granted-rtc-not-subscribed.ts';
import { grantedRtcOrderedRelay } from './scenarios/granted-rtc/granted-rtc-ordered-relay.ts';
import { grantedRtcPrincipalDelivered } from './scenarios/granted-rtc/granted-rtc-principal-delivered.ts';
import { grantedRtcPublishRefused } from './scenarios/granted-rtc/granted-rtc-publish-refused.ts';
import { grantedRtcReceiptedDelivered } from './scenarios/granted-rtc/granted-rtc-receipted-delivered.ts';
import { grantedRtcRelayOnly } from './scenarios/granted-rtc/granted-rtc-relay-only.ts';
import { grantedRtcRevokedPublisher } from './scenarios/granted-rtc/granted-rtc-revoked-publisher.ts';
import { grantedRtcUnicastDelivered } from './scenarios/granted-rtc/granted-rtc-unicast-delivered.ts';
import { handOverFrozenUnsubscribed } from './scenarios/hand-over/hand-over-frozen-unsubscribed.ts';
import { handOverLateJoiner } from './scenarios/hand-over/hand-over-late-joiner.ts';
import { handOverLeftOut } from './scenarios/hand-over/hand-over-left-out.ts';
import { handOverMidStream } from './scenarios/hand-over/hand-over-mid-stream.ts';
import { handOverReload, handOverReloadCheckpoint } from './scenarios/hand-over/hand-over-reload.ts';
import { handOverTrackOrder } from './scenarios/hand-over/hand-over-track-order.ts';
import { handOverWsLegReorder } from './scenarios/hand-over/hand-over-ws-leg-reorder.ts';
import { leaderConfirms } from './scenarios/leader-ack/leader-confirms.ts';
import { leaderOutsideList } from './scenarios/leader-ack/leader-outside-list.ts';
import { noLeaderRefused } from './scenarios/leader-ack/no-leader-refused.ts';
import { checkpointLag } from './scenarios/local-checkpoint/checkpoint-lag.ts';
import { checkpointRecovery } from './scenarios/local-checkpoint/checkpoint-recovery.ts';
import { flushOnHide } from './scenarios/local-checkpoint/flush-on-hide.ts';
import { fencedCatchUp } from './scenarios/membership-fence/fenced-catch-up.ts';
import { fencedDelivery } from './scenarios/membership-fence/fenced-delivery.ts';
import { fencedRejection } from './scenarios/membership-fence/fenced-rejection.ts';
import { leftSenderOwnRefusal } from './scenarios/membership-fence/left-sender-own-refusal.ts';
import { noFallbackAfterDeadline } from './scenarios/no-fallback-after-deadline.ts';
import { notYetInSync } from './scenarios/not-yet-in-sync.ts';
import { orderingResync } from './scenarios/ordering-resync.ts';
import { pacedCancel } from './scenarios/publication/paced-cancel.ts';
import { pacedCapacity } from './scenarios/publication/paced-capacity.ts';
import { pacedExpiry } from './scenarios/publication/paced-expiry.ts';
import { pacedFairness } from './scenarios/publication/paced-fairness.ts';
import { pacedIsolationLists } from './scenarios/publication/paced-isolation-lists.ts';
import { pacedIsolationResources } from './scenarios/publication/paced-isolation-resources.ts';
import { pacedLatest } from './scenarios/publication/paced-latest.ts';
import { pacedNewestN } from './scenarios/publication/paced-newest-n.ts';
import { orderingGapRepair } from './scenarios/range-repair/ordering-gap-repair.ts';
import { repairExhausted } from './scenarios/range-repair/repair-exhausted.ts';
import { receiptExhaustedFallback } from './scenarios/receipt-exhausted-fallback.ts';
import { receiptedAudience } from './scenarios/receipted-audience.ts';
import { receiptedRelayPath } from './scenarios/relay-path/receipted-relay-path.ts';
import {
    RELAY_FORWARDS_NAME,
    relayedGapRenewal,
    relayedUnreceiptedGapRenewal
} from './scenarios/relay-path/relayed-gap-renewal.ts';
import { relayedLossRepair } from './scenarios/relay-path/relayed-loss-repair.ts';
import { replyCorrelated } from './scenarios/reply/reply-correlated.ts';
import { replyFirstWins } from './scenarios/reply/reply-first-wins.ts';
import { replyTimeoutLate } from './scenarios/reply/reply-timeout-late.ts';
import { replyUndelivered } from './scenarios/reply/reply-undelivered.ts';
import { roomRtcForgedOrderedSequence } from './scenarios/room-rtc/room-rtc-forged-ordered-sequence.ts';
import { roomRtcForgedSender } from './scenarios/room-rtc/room-rtc-forged-sender.ts';
import { roomRtcMissingProof } from './scenarios/room-rtc/room-rtc-missing-proof.ts';
import { serverCommand } from './scenarios/server-command.ts';
import { serverOrderedEntry } from './scenarios/server-ordered-entry.ts';
import { serverOriginated } from './scenarios/server-originated.ts';
import { storageUnavailable } from './scenarios/storage-unavailable.ts';
import { grantedTopicSendWithoutGrant } from './scenarios/topic-policy/granted-topic-send-without-grant.ts';
import { livePublicationOnOutboxTopic } from './scenarios/topic-policy/live-publication-on-outbox-topic.ts';
import { payloadOverDeclaredTopicLimit } from './scenarios/topic-policy/payload-over-declared-topic-limit.ts';
import { roomScopedSendWithoutRoom } from './scenarios/topic-policy/room-scoped-send-without-room.ts';
import { subscriptionDelivery } from './scenarios/topic-subscription/subscription-delivery.ts';
import { subscriptionOrderedEntry } from './scenarios/topic-subscription/subscription-ordered-entry.ts';
import { subscriptionOrderedOmission } from './scenarios/topic-subscription/subscription-ordered-omission.ts';
import { subscriptionOrderedReconnect } from './scenarios/topic-subscription/subscription-ordered-reconnect.ts';
import { subscriptionRevokeDisconnected } from './scenarios/topic-subscription/subscription-revoke-disconnected.ts';
import { subscriptionSuccessor } from './scenarios/topic-subscription/subscription-successor.ts';
import { subscriptionTokenCount } from './scenarios/topic-subscription/subscription-token-count.ts';
import { unicastFallback } from './scenarios/unicast-fallback.ts';
import { capacityAge } from './scenarios/volatile-bound/capacity-age.ts';
import { capacityTracks } from './scenarios/volatile-bound/capacity-tracks.ts';
import { capacity } from './scenarios/volatile-bound/capacity.ts';
import { orderedTrackRate } from './scenarios/volatile-bound/ordered-track-rate.ts';
import { volatileDefault } from './scenarios/volatile-default.ts';
import { wsUnicastReceipt } from './scenarios/ws-unicast-receipt.ts';

export interface AlmConformanceScenario {
    readonly scenarioId: AlmConformanceScenarioId;
    /** Every recipe, command, handle and type id the pair mints derives from it; distinct per recipe pair. */
    readonly scenarioKey: string;
    readonly roles: readonly AlmConformanceRole[];
    readonly laneFamily: AlmConformanceLaneFamily;
    readonly sender: RallarBlackBoxTestRecipe;
    readonly receiver: RallarBlackBoxTestRecipe;
    /** The second recipient's recipe; undefined exactly when `roles` does not declare `recipient-b`. */
    readonly recipientB: RallarBlackBoxTestRecipe | undefined;
    /** The sender's second page's recipe; undefined exactly when `roles` does not declare `successor`. */
    readonly successor: RallarBlackBoxTestRecipe | undefined;
    /** The second session of the sender's principal; undefined exactly when `roles` does not declare `sibling`. */
    readonly sibling: RallarBlackBoxTestRecipe | undefined;
    /** The second producer's recipe; undefined exactly when `roles` does not declare `publisher-b`. */
    readonly publisherB: RallarBlackBoxTestRecipe | undefined;
    /**
     * Each declared role's recipe in its parts, so a combined recipe shares one prologue and runs each body. A role
     * recipe of a `barriered` cell also holds its cell's barriers: one after its prologue, one after its arming run.
     */
    readonly partsByRole: AlmCellPartsByRole;
    readonly tags: readonly AlmConformanceTag[];
    /** The owner's command after which the lane starts the successor; undefined starts it once the owner page ended. */
    readonly successorGate: AlmConformanceScenarioGate | undefined;
    /** How the lane ends the owner page before its successor runs; undefined exactly when `roles` declares no successor. */
    readonly ownerEnd: AlmConformanceOwnerEnd | undefined;
    /** Whether the cell reshapes its room's topology; the lane plan orders a shared room by it. */
    readonly roomTopology: AlmConformanceRoomTopology;
    /** Where the cell runs; the lane plan gives an `own` cell a room of its own unless its family chains its sessions. */
    readonly room: AlmConformanceCellRoom;
    /** One role's later recipe; undefined when every role runs one. */
    readonly continuation: AlmConformanceContinuation | undefined;
}

/** A command of `role`'s recipe, after which the lane starts a recipe it holds back. */
export interface AlmConformanceScenarioGate {
    readonly role: AlmConformanceRole;
    readonly commandId: string;
}

/**
 * A recipe the lane starts on `role`'s agent, on its open connection, once that role's first recipe ended and the
 * gate's command passed.
 */
export interface AlmConformanceContinuation {
    readonly role: AlmConformanceRole;
    readonly gate: AlmConformanceScenarioGate;
    readonly recipe: RallarBlackBoxTestRecipe;
}

interface AlmRecipeDiagnosticSelection {
    readonly almDiagnostics: boolean;
    readonly deliveryDiagnostics: boolean;
}

interface AlmConformanceRecipeInput extends AlmConformanceCellPartsInput {
    /** Set only on the sender of a scenario that pins its receipt identity. */
    readonly receiptRoles: AlmConformanceReceiptRoles | undefined;
    /** Set on both roles of a scenario whose sender reloads its page. */
    readonly reloadCheckpoint: AlmReloadCheckpoint | undefined;
    /** Set only on the sender of a scenario at least one of whose origins must relay its send. */
    readonly relayedReceiptOrigins: readonly AlmConformanceRole[] | undefined;
    /** Set only on the sender of a scenario at least one of whose origins must admit a relayed gap request. */
    readonly relayedGapRenewalRequestNumber: number | undefined;
    /** Set only on the sender of a scenario some page of which must lose a relayed forward. */
    readonly relayedLoss: AlmConformanceRelayedLoss | undefined;
    /** Set only on the sender of a scenario with a relayed gap renewal whose receipt may end either way. */
    readonly relayedGapRenewalEitherEndRead: AlmConformanceEitherEndRead | undefined;
    /** Set only on the sender of a scenario none of whose receipts may confirm that role. */
    readonly unconfirmedReceiptRole: AlmConformanceRole | undefined;
    /** Set on every role of a scenario whose longest step outlasts the lane's ordinary recipe budget. */
    readonly recipeRunExtensionMs: number | undefined;
    /** The definition's mid-body re-settles, which only a barriered cell runs; empty when it declares none. */
    readonly resettles: readonly AlmCellResettle[];
}

interface AlmConformanceRoleCell {
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly parts: AlmConformanceCellParts;
}

/** RTC-with-WS-fallback injects one fault per carrier before starting the expiring send. */
const MAX_DEADLINE_EXPIRY_FAULT_BUDGET_MS = FAULT_TIMEOUT_MS * 2;
/** The absence window must contain pre-send faults, the message lifetime, and post-expiry proof. */
const MINIMUM_DEADLINE_MS = MAX_DEADLINE_EXPIRY_FAULT_BUDGET_MS +
    EXPIRY_TTL_MS +
    MINIMUM_POST_EXPIRY_OBSERVATION_MS +
    RESPONSE_MARGIN_MS;

/**
 * `volatileDefault` is declared first. Its storage window opens with a reset, so only durable work an earlier cell
 * left on a timer inside that window could count against its zero; a shuffled lane order or the hosted combined
 * recipe, which hoists every `delivery-reload` ahead of it, may expose that.
 */
const ALM_CONFORMANCE_SCENARIOS: readonly AlmConformanceScenarioDefinition[] = [
    volatileDefault,
    boundedRejection,
    deadlineExpiry,
    deliveryBaseline,
    deliveryLifecycle,
    durableOptIn,
    deliveryReload,
    storageUnavailable,
    checkpointRecovery,
    checkpointLag,
    orderingResync,
    orderingGapRepair,
    repairExhausted,
    seededLossStream,
    seededLossUnreceiptedStream,
    lostStreamStart,
    lostStreamStartBounded,
    seededJitterStream,
    edgeOrderStream,
    edgeOrderJitterStream,
    edgeOrderLossStream,
    edgeOrderReload,
    edgeOrderLateJoin,
    edgeOrderUnretriedLossStream,
    edgeOrderSupersedence,
    edgeOrderLiveStream,
    ...crossCarrierDuplicate,
    notYetInSync,
    fallbackWithinDeadline,
    receiptExhaustedFallback,
    noFallbackAfterDeadline,
    handOverWsLegReorder,
    handOverTrackOrder,
    handOverReload,
    handOverReloadCheckpoint,
    wsUnicastReceipt,
    roomLessUnicastReceipt,
    unicastFallback,
    serverCommand,
    serverCommandRefusedAtCall,
    serverOriginated,
    serverOrderedEntry,
    capacity,
    capacityAge,
    capacityTracks,
    orderedTrackRate,
    replyCorrelated,
    replyTimeoutLate,
    replyUndelivered,
    pacedLatest,
    pacedNewestN,
    pacedExpiry,
    pacedCapacity,
    pacedFairness,
    pacedCancel,
    pacedIsolationResources,
    pacedIsolationLists,
    grantedRtcDelivered,
    grantedRtcMissingProof,
    grantedRtcPublishRefused,
    grantedRtcReceiptedDelivered,
    grantedRtcRevokedPublisher,
    grantedRtcUnicastDelivered,
    grantedTopicSendWithoutGrant,
    livePublicationOnOutboxTopic,
    payloadOverDeclaredTopicLimit,
    roomScopedSendWithoutRoom,
    backpressureHandsOver,
    backpressureRefused,
    backpressureDeferred,
    ownShareUnderInbound,
    bufferedTrackDrains,
    churnBoundedTracks,
    ...receiptedAudience,
    fencedDelivery,
    fencedCatchUp,
    fencedRejection,
    leftSenderOwnRefusal,
    handOverMidStream,
    handOverLeftOut,
    handOverLateJoiner,
    handOverFrozenUnsubscribed,
    principalDelivery,
    fixedListDelivery,
    edgeOrderAudiences,
    worldRouting,
    grantedRtcPrincipalDelivered,
    leaderConfirms,
    noLeaderRefused,
    leaderOutsideList,
    claimFirstWins,
    claimExpiresReclaims,
    claimRefusedOnRtc,
    replyFirstWins,
    durableTakeover,
    flushOnHide,
    subscriptionDelivery,
    subscriptionTokenCount,
    subscriptionRevokeDisconnected,
    subscriptionOrderedEntry,
    subscriptionOrderedOmission,
    subscriptionOrderedReconnect,
    subscriptionSuccessor,
    grantedRtcForgedSender,
    grantedRtcNotSubscribed,
    grantedRtcListDelivered,
    grantedRtcListNonHolder,
    grantedRtcListLaneRoles,
    roomRtcMissingProof,
    roomRtcForgedSender,
    roomRtcForgedOrderedSequence,
    receiptedRelayPath,
    grantedRtcRelayOnly,
    grantedRtcOrderedRelay,
    grantedRtcEdgeOrderStream,
    relayedGapRenewal,
    relayedUnreceiptedGapRenewal,
    relayedLossRepair
];

export function createAlmConformanceRecipes(
    input: CreateAlmConformanceRecipesInput
): readonly AlmConformanceScenario[] {
    if (input.deadlineMs < MINIMUM_DEADLINE_MS) {
        throw new RangeError(
            `createAlmConformanceRecipes requires deadlineMs of at least ${MINIMUM_DEADLINE_MS}.`
        );
    }

    return ALM_CONFORMANCE_SCENARIOS
        .filter((definition) =>
            definition.carriers.includes(input.carrier) && input.laneFamilies.includes(definition.laneFamily) &&
            (definition.principalRoles ?? []).every((role) => input.principalIdsByRole[role] !== undefined)
        )
        .map((definition) =>
            toAlmConformanceScenario(input, definition, { almDiagnostics: true, deliveryDiagnostics: false })
        );
}

/** Independent pages own the entire diagnostic history of each specialised delivery run. */
export function createAlmDeliveryDiagnosticsRecipes(
    input: CreateAlmConformanceRecipesInput,
    almDiagnostics: boolean
): AlmConformanceScenario {
    return toAlmConformanceScenario(input, {
        ...deliveryBaseline,
        scenarioKey: almDiagnostics ? 'delivery-diagnostics-on' : 'delivery-diagnostics-off'
    }, { almDiagnostics, deliveryDiagnostics: true });
}

export function toAlmConformanceRoleRecipe(
    scenario: AlmConformanceScenario,
    role: AlmConformanceRole
): RallarBlackBoxTestRecipe | undefined {
    switch (role) {
        case 'recipient-b':
            return scenario.recipientB;
        case 'publisher-b':
            return scenario.publisherB;
        default:
            return scenario[role];
    }
}

function toAlmConformanceScenario(
    input: CreateAlmConformanceRecipesInput,
    definition: AlmConformanceScenarioDefinition,
    diagnostics: AlmRecipeDiagnosticSelection
): AlmConformanceScenario {
    const roomTopology = definition.roomTopology ?? 'kept';
    const cells = toRoleCells({ input, definition, diagnostics, roomTopology });
    const toDeclaredRecipe = (role: AlmConformanceRole) => cells.get(role)?.recipe;
    const scenario: AlmConformanceScenario = {
        scenarioId: definition.scenarioId,
        scenarioKey: definition.scenarioKey,
        roles: definition.roles,
        laneFamily: definition.laneFamily,
        tags: definition.tags,
        sender: toRequiredRecipe(definition, toDeclaredRecipe('sender')),
        receiver: toRequiredRecipe(definition, toDeclaredRecipe('receiver')),
        recipientB: toDeclaredRecipe('recipient-b'),
        successor: toDeclaredRecipe('successor'),
        sibling: toDeclaredRecipe('sibling'),
        publisherB: toDeclaredRecipe('publisher-b'),
        partsByRole: Object.fromEntries([...cells].map(([role, cell]) => [role, cell.parts])),
        successorGate: undefined,
        ownerEnd: definition.roles.includes('successor') ? definition.ownerEnd ?? 'close' : undefined,
        roomTopology,
        room: definition.room ?? 'family',
        continuation: undefined
    };
    return { ...scenario, ...toHeldBackRecipes(input, definition, scenario) };
}

function toRequiredRecipe(
    definition: AlmConformanceScenarioDefinition,
    recipe: RallarBlackBoxTestRecipe | undefined
): RallarBlackBoxTestRecipe {
    if (recipe === undefined) {
        throw new Error(`${definition.scenarioKey} must declare both the sender and the receiver.`);
    }
    return recipe;
}

/** The recipes the lane holds back until a command of a role recipe passed: the successor, and a continuation. */
function toHeldBackRecipes(
    input: CreateAlmConformanceRecipesInput,
    definition: AlmConformanceScenarioDefinition,
    scenario: AlmConformanceScenario
): Pick<AlmConformanceScenario, 'successorGate' | 'continuation'> {
    const toGate = (gate: AlmConformanceRecipeGate) => toScenarioGate({ input, definition, scenario, gate });
    return {
        successorGate: definition.successorGate && toGate(definition.successorGate),
        continuation: definition.continuation && {
            role: definition.continuation.role,
            gate: toGate(definition.continuation.gate),
            recipe: toContinuationRecipe(input, definition, definition.continuation)
        }
    };
}

function toStepInput(
    input: CreateAlmConformanceRecipesInput,
    definition: AlmConformanceScenarioDefinition,
    role: AlmConformanceRole
): AlmConformanceStepInput {
    return {
        input,
        scenarioId: definition.scenarioId,
        scenarioKey: definition.scenarioKey,
        role,
        roles: definition.roles,
        messages: toDefinitionMessages(definition),
        connect: definition.connect
    };
}

function toDefinitionMessages(definition: AlmConformanceScenarioDefinition): AlmConformanceMessages {
    return definition.startGrants === undefined
        ? { messageSelector: definition.messageSelector, topic: definition.topic, order: definition.order }
        : {
            messageSelector: definition.messageSelector,
            startGrants: definition.startGrants,
            order: definition.order
        };
}

interface ToScenarioGateInput {
    readonly input: CreateAlmConformanceRecipesInput;
    readonly definition: AlmConformanceScenarioDefinition;
    /** The scenario's role recipes, one of which must hold the gate's command. */
    readonly scenario: AlmConformanceScenario;
    readonly gate: AlmConformanceRecipeGate;
}

/**
 * A gate names a command of its role's recipe; one that names none would hold its recipe back to the lane's timeout.
 */
function toScenarioGate(gateInput: ToScenarioGateInput): AlmConformanceScenarioGate {
    const { input, definition, scenario, gate } = gateInput;
    const commandId = toCommandId(toStepInput(input, definition, gate.role), gate.commandName);
    const recipe = toAlmConformanceRoleRecipe(scenario, gate.role);
    if (!recipe?.commands.some((command) => command.commandId === commandId)) {
        throw new Error(`${recipe?.recipeId ?? gate.role} names no ${commandId} command for its gate.`);
    }
    return { role: gate.role, commandId };
}

/**
 * The role's later steps run on the connection its first recipe opened, so the recipe carries no prologue; its own
 * stats read ends the recipe. Its waits read the cell's history, the role's first recipe included.
 */
function toContinuationRecipe(
    input: CreateAlmConformanceRecipesInput,
    definition: AlmConformanceScenarioDefinition,
    continuation: AlmConformanceContinuationDefinition
): RallarBlackBoxTestRecipe {
    const step = toStepInput(input, definition, continuation.role);
    const recipe: RallarBlackBoxTestRecipe = {
        schemaVersion: 1,
        recipeId: `${toAlmCellCommandPrefix(input.carrier, definition.scenarioKey)}-${continuation.role}-continuation`,
        name: `ALM conformance ${definition.scenarioKey} ${continuation.role} continuation over ${input.carrier}`,
        continueOnFailure: false,
        metadata: {
            profile: 'alm-conformance',
            carrier: input.carrier,
            scenarioId: definition.scenarioId,
            group: toRoomRef(input.group)
        },
        commands: toCellHistoryMarkedCommands(step, [
            ...continuation.toCommands(step),
            toStatsCommand(step, 'continuation-stats')
        ])
    };
    return resolveAlmConformancePrincipals(recipe, input.principalIdsByRole);
}

interface AlmRoleCellsInput {
    readonly input: CreateAlmConformanceRecipesInput;
    readonly definition: AlmConformanceScenarioDefinition;
    readonly diagnostics: AlmRecipeDiagnosticSelection;
    readonly roomTopology: AlmConformanceRoomTopology;
}

/** Every declared role's cell; a role's settle reads the other roles' parts, so all parts come first. */
function toRoleCells(
    { input, definition, diagnostics, roomTopology }: AlmRoleCellsInput
): ReadonlyMap<AlmConformanceRole, AlmConformanceRoleCell> {
    const recipeInputs = definition.roles.map((role) => {
        const step = toStepInput(input, definition, role);
        const producer = role === 'sender' || role === 'successor' || role === 'publisher-b';
        const commands = producer ? definition.toSenderCommands(step) : definition.toRecipientCommands(step);
        const recipeInput: AlmConformanceRecipeInput = {
            ...step,
            ...diagnostics,
            commands,
            roomTopology,
            skipGuarded: isAlmCellSkipGuarded(definition, !producer, input.carrier),
            orderedTrackRate: definition.orderedTrackRate?.roles.includes(role) === true
                ? definition.orderedTrackRate.figure
                : undefined,
            receiptRoles: role === 'sender' ? definition.toReceiptRoles?.(input.carrier) : undefined,
            reloadCheckpoint: definition.toReloadCheckpoint?.(step),
            relayedReceiptOrigins: role === 'sender' ? definition.relayedReceiptOrigins : undefined,
            relayedGapRenewalRequestNumber: role === 'sender' ? definition.relayedGapRenewalRequestNumber : undefined,
            relayedGapRenewalEitherEndRead: role === 'sender' ? definition.relayedGapRenewalEitherEndRead : undefined,
            relayedLoss: role === 'sender' ? definition.relayedLoss : undefined,
            unconfirmedReceiptRole: role === 'sender' ? definition.unconfirmedReceiptRole : undefined,
            recipeRunExtensionMs: computeRecipeRunExtensionMs(definition, step),
            resettles: definition.resettles ?? []
        };
        return { recipeInput, parts: toAlmConformanceCellParts(recipeInput) };
    });
    const partsByRole = Object.fromEntries(recipeInputs.map(({ recipeInput, parts }) => [recipeInput.role, parts]));
    return new Map(recipeInputs.map(({ recipeInput, parts }) => [
        recipeInput.role,
        toRoleCell(recipeInput, parts, toAlmCellSettledBody(recipeInput, partsByRole))
    ]));
}

/**
 * What the role's recipe runs past the lane's ordinary budget: the cell's own longest step, and in a barriered cell
 * every re-settle's budget, which no command of its body accounts for. Undefined when neither adds anything.
 */
function computeRecipeRunExtensionMs(
    definition: AlmConformanceScenarioDefinition,
    step: AlmConformanceStepInput
): number | undefined {
    const ownMs = definition.toRecipeRunExtensionMs?.(step);
    const resettlesMs = computeAlmCellResettlesBudgetMs(step, definition.resettles ?? []);
    return ownMs === undefined && resettlesMs === 0 ? undefined : (ownMs ?? 0) + resettlesMs;
}

/** The role's recipe, its prologue then its settled body, and its parts, all with the role's principals resolved. */
function toRoleCell(
    recipeInput: AlmConformanceRecipeInput,
    parts: AlmConformanceCellParts,
    settledBody: readonly RallarBlackBoxTestCommand[]
): AlmConformanceRoleCell {
    const toResolvedRecipe = (commands: readonly RallarBlackBoxTestCommand[]) =>
        resolveAlmConformancePrincipals(
            toAlmConformanceRecipe(recipeInput, commands),
            recipeInput.input.principalIdsByRole
        );
    const recipe = toResolvedRecipe([...parts.prologue, ...settledBody]);
    const resolvedParts = toResolvedRecipe([...parts.prologue, ...parts.startState, ...parts.body]).commands;
    const startStateEnd = parts.prologue.length + parts.startState.length;
    return {
        recipe,
        parts: {
            prologue: resolvedParts.slice(0, parts.prologue.length),
            startState: resolvedParts.slice(parts.prologue.length, startStateEnd),
            body: resolvedParts.slice(startStateEnd)
        }
    };
}

function toAlmConformanceRecipe(
    recipe: AlmConformanceRecipeInput,
    commands: readonly RallarBlackBoxTestCommand[]
): RallarBlackBoxTestRecipe {
    const carrier = recipe.input.carrier;
    return {
        schemaVersion: 1,
        recipeId: `${toAlmCellCommandPrefix(carrier, recipe.scenarioKey)}-${recipe.role}`,
        name: recipe.deliveryDiagnostics
            ? `ALM delivery diagnostics ${recipe.almDiagnostics ? 'On' : 'Off'} ${recipe.role} over ${carrier}`
            : `ALM conformance ${recipe.scenarioKey} ${recipe.role} over ${carrier}`,
        continueOnFailure: false,
        metadata: toAlmConformanceRecipeMetadata(recipe),
        commands
    };
}

function toAlmConformanceRecipeMetadata(recipe: AlmConformanceRecipeInput): RallarBlackBoxTestRecord {
    return {
        profile: recipe.deliveryDiagnostics ? 'alm-delivery-diagnostics' : 'alm-conformance',
        ...(recipe.deliveryDiagnostics
            ? { almDiagnostics: recipe.almDiagnostics, freshRuntimeRequired: true }
            : {}),
        carrier: recipe.input.carrier,
        scenarioId: recipe.scenarioId,
        group: toRoomRef(recipe.input.group),
        ...(recipe.reloadCheckpoint === undefined
            ? {}
            : { almReloadCheckpoints: [{ ...recipe.reloadCheckpoint }] }),
        ...(recipe.receiptRoles === undefined
            ? {}
            : { almReceiptRoles: [toReceiptRolesMetadata(recipe, recipe.receiptRoles)] }),
        ...(recipe.relayedReceiptOrigins === undefined
            ? {}
            : { almRelayedReceiptOrigins: toRelayedReceiptOriginsMetadata(recipe, recipe.relayedReceiptOrigins) }),
        ...(recipe.relayedGapRenewalRequestNumber === undefined
            ? {}
            : {
                almRelayedGapRenewalForwards: toRelayedGapRenewalForwardsMetadata(
                    recipe,
                    recipe.relayedGapRenewalRequestNumber,
                    recipe.relayedGapRenewalEitherEndRead
                )
            }),
        ...(recipe.relayedLoss === undefined
            ? {}
            : { almRelayedLoss: toRelayedLossMetadata(recipe, recipe.relayedLoss) }),
        ...(recipe.unconfirmedReceiptRole === undefined
            ? {}
            : { almUnconfirmedReceiptRole: recipe.unconfirmedReceiptRole }),
        ...toAlmRecipeRunExtensionMetadata(recipe.recipeRunExtensionMs)
    };
}

/** Names the send whose receipt the roles describe, so a combined recipe carries one entry per scenario. */
function toReceiptRolesMetadata(
    step: AlmConformanceStepInput,
    roles: AlmConformanceReceiptRoles
): RallarBlackBoxTestRecord {
    return {
        handleId: toSendHandleId({ ...step, index: 1 }),
        confirmed: roles.confirmed,
        unconfirmed: roles.unconfirmed,
        outsideAudience: roles.outsideAudience
    };
}

/** Names the first send of each origin, the handle whose ending receipt shows whether that send was relayed. */
function toRelayedReceiptOriginsMetadata(
    step: AlmConformanceStepInput,
    origins: readonly AlmConformanceRole[]
): readonly RallarBlackBoxTestRecord[] {
    return origins.map((role) => ({ role, handleId: toSendHandleId({ ...step, role, index: 1 }) }));
}

/**
 * Names the lowest request number a relay must have forwarded, every page's record of the forwards it relayed, and the
 * handle reads whose receipt may end either way.
 */
function toRelayedGapRenewalForwardsMetadata(
    step: AlmConformanceStepInput,
    requestNumber: number,
    eitherEndRead: AlmConformanceEitherEndRead | undefined
): RallarBlackBoxTestRecord {
    return {
        requestNumber,
        records: step.roles.map((role) => ({ role, commandId: toCommandId({ ...step, role }, RELAY_FORWARDS_NAME) })),
        eitherEndReads: eitherEndRead === undefined
            ? []
            : eitherEndRead.roles.map((role) => ({
                role,
                commandId: toCommandId({ ...step, role }, eitherEndRead.resultName)
            }))
    };
}

/** Names each track's commands by the ids they run as on their pages. */
function toRelayedLossMetadata(
    step: AlmConformanceStepInput,
    loss: AlmConformanceRelayedLoss
): RallarBlackBoxTestRecord {
    const toId = (role: AlmConformanceRole, name: string) => toCommandId({ ...step, role }, name);
    return {
        tracks: loss.tracks.map((track) => ({
            origin: track.origin,
            sends: track.sends.map((name) => toId(track.origin, name)),
            originLoss: {
                seq: track.originLoss.seq,
                arm: toId(track.origin, track.originLoss.loss.arm),
                release: toId(track.origin, track.originLoss.loss.release)
            },
            relayLoss: {
                seq: track.relayLoss.seq,
                losses: track.relayLoss.losses.map(({ role, arm, release }) => ({
                    role,
                    arm: toId(role, arm),
                    release: toId(role, release)
                }))
            },
            handles: track.handles.map(({ seq, name }) => ({ seq, commandId: toId(track.origin, name) })),
            record: toId(track.origin, track.record),
            receivers: track.receivers.map(({ role, received, record }) => ({
                role,
                received: toId(role, received),
                record: toId(role, record)
            }))
        }))
    };
}
