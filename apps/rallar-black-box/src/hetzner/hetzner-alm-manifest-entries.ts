import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { requireAlmCellParts } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-cell-parts.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { AlmConformanceLaneFamily } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { toAlmReloadCheckpoints } from '@shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import { toAlmCellArming } from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-arming.ts';
import {
    toAlmCellBarrier,
    type AlmCellBarrierPhase
} from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-barrier.ts';
import { toAlmCellCommandPrefix } from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-command-prefix.ts';
import { toAlmCellPlacedBody } from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-placed-body.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { readAlmReceiptRolesEntries } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-receipt-role-identity.ts';
import { roomLessUnicastReceipt } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/audiences/room-less-unicast-receipt.ts';
import { serverCommandRefusedAtCall } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/call-refusal/server-command-refused-at-call.ts';
import { claimExpiresReclaims } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/claim/claim-expires-reclaims.ts';
import { claimFirstWins } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/claim/claim-first-wins.ts';
import { claimRefusedOnRtc } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/claim/claim-refused-on-rtc.ts';
import { backpressureDeferred } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/congestion/backpressure-deferred.ts';
import { backpressureHandsOver } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/congestion/backpressure-hands-over.ts';
import { backpressureRefused } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/congestion/backpressure-refused.ts';
import { edgeOrderLateJoin } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-late-join.ts';
import { edgeOrderLiveStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-live-stream.ts';
import { edgeOrderLossStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-loss-stream.ts';
import { edgeOrderReload } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-reload.ts';
import {
    edgeOrderJitterStream,
    edgeOrderStream
} from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-stream.ts';
import { edgeOrderSupersedence } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-supersedence.ts';
import { edgeOrderUnretriedLossStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/edge-order-unretried-loss-stream.ts';
import { bufferedTrackDrains } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fairness/buffered-track-drains.ts';
import { churnBoundedTracks } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fairness/churn-bounded-tracks.ts';
import { ownShareUnderInbound } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fairness/own-share-under-inbound.ts';
import { lostStreamStartBounded } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fault-streams/lost-stream-start-bounded.ts';
import { lostStreamStart } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fault-streams/lost-stream-start.ts';
import { seededJitterStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fault-streams/seeded-jitter-stream.ts';
import { seededLossStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fault-streams/seeded-loss-stream.ts';
import { seededLossUnreceiptedStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/fault-streams/seeded-loss-unreceipted-stream.ts';
import { handOverLateJoiner } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-late-joiner.ts';
import { handOverLeftOut } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-left-out.ts';
import { handOverMidStream } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-mid-stream.ts';
import {
    handOverReload,
    handOverReloadCheckpoint
} from '@shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-reload.ts';
import { handOverTrackOrder } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-track-order.ts';
import { handOverWsLegReorder } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/hand-over/hand-over-ws-leg-reorder.ts';
import { leaderConfirms } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/leader-ack/leader-confirms.ts';
import { leaderOutsideList } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/leader-ack/leader-outside-list.ts';
import { noLeaderRefused } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/leader-ack/no-leader-refused.ts';
import { fencedCatchUp } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/membership-fence/fenced-catch-up.ts';
import { fencedDelivery } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/membership-fence/fenced-delivery.ts';
import { fencedRejection } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/membership-fence/fenced-rejection.ts';
import { leftSenderOwnRefusal } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/membership-fence/left-sender-own-refusal.ts';
import { pacedIsolationLists } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/publication/paced-isolation-lists.ts';
import { orderingGapRepair } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/range-repair/ordering-gap-repair.ts';
import { orderingSkipsTold } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/range-repair/ordering-skips-told.ts';
import { repairExhausted } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/range-repair/repair-exhausted.ts';
import {
    forgedRecipientAck,
    unsignedAckRefused
} from '@shared-test/rallar-bb-test/conformance/alm/scenarios/receipted-audience.ts';
import { receiptedRelayPath } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/receipted-relay-path.ts';
import {
    relayedGapRenewal,
    relayedUnreceiptedGapRenewal
} from '@shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/relayed-gap-renewal.ts';
import { replyCorrelated } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/reply/reply-correlated.ts';
import { replyFirstWins } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/reply/reply-first-wins.ts';
import { replyTimeoutLate } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/reply/reply-timeout-late.ts';
import { replyUndelivered } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/reply/reply-undelivered.ts';
import { roomRtcForgedOrderedSequence } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/room-rtc/room-rtc-forged-ordered-sequence.ts';
import { roomRtcForgedSender } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/room-rtc/room-rtc-forged-sender.ts';
import { roomRtcMissingProof } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/room-rtc/room-rtc-missing-proof.ts';
import { serverOriginated } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/server-originated.ts';
import { livePublicationOnOutboxTopic } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/topic-policy/live-publication-on-outbox-topic.ts';
import { payloadOverDeclaredTopicLimit } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/topic-policy/payload-over-declared-topic-limit.ts';
import { roomScopedSendWithoutRoom } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/topic-policy/room-scoped-send-without-room.ts';
import { capacityAge } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/volatile-bound/capacity-age.ts';
import { capacityRoomTracks } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/volatile-bound/capacity-room-tracks.ts';
import { capacityTracks } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/volatile-bound/capacity-tracks.ts';
import { orderedTrackRate } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/volatile-bound/ordered-track-rate.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestRtcConnectCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import type { HetznerDistributedManifestEntry } from './hetzner-manifest-entry.ts';
import {
    createBudgetedManifestEntry,
    createRootBoundManifestEntry,
    HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER,
    HETZNER_DISTRIBUTED_MANIFEST_GROUP
} from './hetzner-manifest-entry.ts';

/** Long enough for the slowest role to finish the windows of the previous scenario while the others wait (D62). */
export const ALM_COMBINED_SCENARIO_BARRIER_TIMEOUT_MS = 60_000;

const ALM_CONFORMANCE_TYPE_ID = 'alm.conformance';

const ALM_CONFORMANCE_DEADLINE_MS = 18_000;

/** The execution budget of each combined reload root (distributed-run-commands.ts), which bounds the hosted run. */
const ALM_CONFORMANCE_2_AGENT_ROOT_BUDGET_MS = 1_800_000;

const ALM_CONFORMANCE_SENDER_CONNECTION = 'almConformanceSender';

const ALM_CONFORMANCE_RECEIVER_CONNECTION = 'almConformanceReceiver';

/** A three-role scenario runs on its own three agents, so each hosted entry combines into its own recipes. */
type AlmConformanceFamily = 'two-agent' | 'three-agent';

/**
 * The lane families each hosted entry carries. The addressed sends ride the 2-agent entry; a same-context scenario
 * needs two pages of one browser context, which no hosted agent has, so no entry carries it. The same-principal
 * audience cells are withheld as the membership fence cells are: their lane evidence is local and the hosted full
 * read's, so manifests 18 and 22 stay as recorded. The four-role topic subscription cells name each role's principal,
 * which a static manifest cannot, and their four-agent manifest is deferred (S2ii-R3), so no entry carries them.
 */
const HOSTED_ALM_LANE_FAMILIES: Readonly<Record<AlmConformanceFamily, readonly AlmConformanceLaneFamily[]>> = {
    'two-agent': ['two-agent', 'addressed'],
    'three-agent': ['three-agent']
};

interface HetznerWithheldAlmScenario {
    readonly scenarioKey: string;
    readonly carriers: readonly AlmConformanceCarrier[];
}

const HETZNER_WITHHELD_ALM_SCENARIOS: readonly HetznerWithheldAlmScenario[] = [
    // The checkpoint tier's lane evidence is local and the hosted full read's; manifest 18 keeps its recorded cells.
    { scenarioKey: 'checkpoint-recovery', carriers: ALM_CONFORMANCE_CARRIERS },
    { scenarioKey: 'checkpoint-lag', carriers: ALM_CONFORMANCE_CARRIERS },
    // The range repair cells' lane evidence is local and the hosted full read's too; manifests 18 and 22 stay as recorded.
    { scenarioKey: 'ordering-gap-repair', carriers: orderingGapRepair.carriers },
    { scenarioKey: 'repair-exhausted', carriers: repairExhausted.carriers },
    // The fault stream cells' lane evidence is local: they were written to change no hosted manifest (D669).
    { scenarioKey: 'seeded-loss-stream', carriers: seededLossStream.carriers },
    { scenarioKey: 'seeded-loss-unreceipted-stream', carriers: seededLossUnreceiptedStream.carriers },
    { scenarioKey: 'lost-stream-start', carriers: lostStreamStart.carriers },
    { scenarioKey: 'lost-stream-start-bounded', carriers: lostStreamStartBounded.carriers },
    { scenarioKey: 'ordering-skips-told', carriers: orderingSkipsTold.carriers },
    { scenarioKey: 'seeded-jitter-stream', carriers: seededJitterStream.carriers },
    // The hand-over cells' lane evidence is local, as the fault streams' is: no hosted manifest changes for them.
    { scenarioKey: 'hand-over-ws-leg-reorder', carriers: handOverWsLegReorder.carriers },
    { scenarioKey: 'hand-over-track-order', carriers: handOverTrackOrder.carriers },
    { scenarioKey: 'hand-over-reload', carriers: handOverReload.carriers },
    { scenarioKey: 'hand-over-reload-checkpoint', carriers: handOverReloadCheckpoint.carriers },
    { scenarioKey: 'hand-over-mid-stream', carriers: handOverMidStream.carriers },
    { scenarioKey: 'hand-over-left-out', carriers: handOverLeftOut.carriers },
    { scenarioKey: 'hand-over-late-joiner', carriers: handOverLateJoiner.carriers },
    // The edge order cells' lane evidence is local too: a combined recipe shares one connect, which declares no order.
    { scenarioKey: 'edge-order-stream', carriers: edgeOrderStream.carriers },
    { scenarioKey: 'edge-order-jitter-stream', carriers: edgeOrderJitterStream.carriers },
    { scenarioKey: 'edge-order-loss-stream', carriers: edgeOrderLossStream.carriers },
    { scenarioKey: 'edge-order-reload', carriers: edgeOrderReload.carriers },
    { scenarioKey: 'edge-order-late-join', carriers: edgeOrderLateJoin.carriers },
    { scenarioKey: 'edge-order-unretried-loss-stream', carriers: edgeOrderUnretriedLossStream.carriers },
    { scenarioKey: 'edge-order-supersedence', carriers: edgeOrderSupersedence.carriers },
    { scenarioKey: 'edge-order-live-stream', carriers: edgeOrderLiveStream.carriers },
    // The membership fence cells' lane evidence is local and the hosted full read's; manifest 22 stays as recorded.
    { scenarioKey: 'fenced-delivery', carriers: fencedDelivery.carriers },
    // A combined recipe keeps only its first prologue, so the recipient that leaves here would miss every later cell.
    { scenarioKey: 'fenced-catch-up', carriers: fencedCatchUp.carriers },
    // The same for the sender, which leaves before it sends.
    { scenarioKey: 'fenced-rejection', carriers: fencedRejection.carriers },
    // And for its RTC sibling's sender, which leaves through its own page before it sends.
    { scenarioKey: 'left-sender-own-refusal', carriers: leftSenderOwnRefusal.carriers },
    // The leader cells' lane evidence is local and the hosted full read's; manifest 22 stays as recorded.
    { scenarioKey: 'leader-confirms', carriers: leaderConfirms.carriers },
    { scenarioKey: 'no-leader-refused', carriers: noLeaderRefused.carriers },
    { scenarioKey: 'leader-outside-list', carriers: leaderOutsideList.carriers },
    // The claim cells' lane evidence is local and the hosted full read's; manifest 22 stays as recorded.
    { scenarioKey: 'claim-first-wins', carriers: claimFirstWins.carriers },
    { scenarioKey: 'claim-expires-reclaims', carriers: claimExpiresReclaims.carriers },
    { scenarioKey: 'claim-refused-on-rtc', carriers: claimRefusedOnRtc.carriers },
    // The room-less unicast's lane evidence is local, as the world send's is; manifest 18 stays as recorded.
    { scenarioKey: 'room-less-unicast-receipt', carriers: roomLessUnicastReceipt.carriers },
    // The call refusal cells' lane evidence is local and the hosted full read's; manifest 18 stays as recorded.
    { scenarioKey: 'server-command-refused-at-call', carriers: serverCommandRefusedAtCall.carriers },
    // The fallback strategy's routed send to the server: its lane evidence is local and the hosted full read's;
    // manifest 18 stays as recorded and keeps `server-command` over ws (T5-1, ruled 2026-12-09).
    { scenarioKey: 'server-command', carriers: ['rtc-with-ws-fallback'] },
    // The topic-policy cells' lane evidence is local and the hosted full read's; manifest 18 stays as recorded. The
    // granted topic's cell names a principal, so no hosted manifest has it anyway.
    { scenarioKey: 'live-publication-on-outbox-topic', carriers: livePublicationOnOutboxTopic.carriers },
    { scenarioKey: 'payload-over-declared-topic-limit', carriers: payloadOverDeclaredTopicLimit.carriers },
    // A hosted Hetzner API declares no room-scoped topic; its lane evidence is local and the hosted full read's.
    { scenarioKey: 'room-scoped-send-without-room', carriers: roomScopedSendWithoutRoom.carriers },
    // The reply cells' lane evidence is local and the hosted full read's; manifests 18 and 22 stay as recorded.
    { scenarioKey: 'reply-correlated', carriers: replyCorrelated.carriers },
    { scenarioKey: 'reply-timeout-late', carriers: replyTimeoutLate.carriers },
    { scenarioKey: 'reply-undelivered', carriers: replyUndelivered.carriers },
    { scenarioKey: 'reply-first-wins', carriers: replyFirstWins.carriers },
    // The age and track bound cells' lane evidence is local and the hosted full read's; manifest 18 stays as recorded.
    { scenarioKey: 'capacity-age', carriers: capacityAge.carriers },
    { scenarioKey: 'capacity-tracks', carriers: capacityTracks.carriers },
    // The room track bound's lane evidence is local, as the ordered track rate's is; manifest 18 stays as recorded.
    { scenarioKey: 'capacity-room-tracks', carriers: capacityRoomTracks.carriers },
    // The ordered track rate's lane evidence is local, as the other ordering cells' is; manifest 18 stays as recorded.
    { scenarioKey: 'ordered-track-rate', carriers: orderedTrackRate.carriers },
    // The congestion cells' lane evidence is local and the hosted full read's; manifest 18 stays as recorded.
    { scenarioKey: 'backpressure-hands-over', carriers: backpressureHandsOver.carriers },
    { scenarioKey: 'backpressure-refused', carriers: backpressureRefused.carriers },
    { scenarioKey: 'backpressure-deferred', carriers: backpressureDeferred.carriers },
    // The fairness cells' lane evidence is local and the hosted full read's; manifest 18 stays as recorded.
    { scenarioKey: 'own-share-under-inbound', carriers: ownShareUnderInbound.carriers },
    { scenarioKey: 'buffered-track-drains', carriers: bufferedTrackDrains.carriers },
    { scenarioKey: 'churn-bounded-tracks', carriers: churnBoundedTracks.carriers },
    // The combined connect carries one selector, the scenario topic's, so no hosted page hears a group-state delta.
    { scenarioKey: 'server-originated', carriers: serverOriginated.carriers },
    // The paced list-isolation cell waits until a hosted run proves the paced send shape on three agents (D481);
    // manifest 22 stays as recorded.
    { scenarioKey: 'paced-isolation-lists', carriers: pacedIsolationLists.carriers },
    // The receipt-proof cells' lane evidence is local (S8-R10, D505); manifest 22 stays as recorded.
    { scenarioKey: 'unsigned-ack-refused', carriers: unsignedAckRefused.carriers },
    { scenarioKey: 'forged-recipient-ack', carriers: forgedRecipientAck.carriers },
    // The room frame proof cells' lane evidence is local too: a rewrite fault stream changes no hosted manifest.
    { scenarioKey: 'room-rtc-missing-proof', carriers: roomRtcMissingProof.carriers },
    { scenarioKey: 'room-rtc-forged-sender', carriers: roomRtcForgedSender.carriers },
    { scenarioKey: 'room-rtc-forged-ordered-sequence', carriers: roomRtcForgedOrderedSequence.carriers },
    // The relay path's lane evidence is local too, and it reshapes its room: a hosted entry places its cells
    // unsettled, and an unsettled placement has no settle behind the reshape.
    { scenarioKey: 'receipted-relay-path', carriers: receiptedRelayPath.carriers },
    { scenarioKey: 'relayed-gap-renewal', carriers: relayedGapRenewal.carriers },
    { scenarioKey: 'relayed-unreceipted-gap-renewal', carriers: relayedUnreceiptedGapRenewal.carriers }
];

export function createAlmConformance2AgentEntry(): HetznerDistributedManifestEntry {
    const scenarios = toAlmConformanceScenariosForAllCarriers('two-agent');

    return createRootBoundManifestEntry({
        filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[17],
        title: 'ALM conformance 2-agent',
        description: 'ALM conformance family (the volatile default, bounded rejection, deadline expiry, delivery ' +
            'baseline, lifecycle, the durable opt-in, durable reload, ordering resync, the cross-carrier duplicate, ' +
            'not-yet-in-sync, fallback within the deadline: a dropped RTC leg, a spent RTC receipt, and no ' +
            'fallback after the deadline, and the addressed sends: a command to the receiver, its unicast ' +
            'fallback, a command to the server, and the volatile session bound, and storage unavailable: a ' +
            'durable send refused typed and one downgraded to volatile) across ws, rtc, and rtc-with-ws-fallback ' +
            'carriers.',
        distributedRunId: 'hetzner-alm-conformance-2-agent',
        recipes: [
            toAlmConformanceCombinedRecipe(scenarios, 'sender', 'two-agent'),
            toAlmConformanceCombinedRecipe(scenarios, 'receiver', 'two-agent')
        ],
        agentCount: 2,
        profiles: ['alm', 'conformance', '2-agent', 'github-free-smoke', 'extended'],
        live: true,
        targetAgentIds: ['controller-01', 'controller-02'],
        targetPolicyMode: 'role-map',
        rolePattern: 'sender-receiver',
        mainline: false,
        diagnostic: false,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: {
            family: 'alm-conformance',
            carriers: [...ALM_CONFORMANCE_CARRIERS],
            scenarios: toAlmConformanceScenarioIds(scenarios)
        }
    }, ALM_CONFORMANCE_2_AGENT_ROOT_BUDGET_MS);
}

/**
 * The three-peer receipted-audience family on three agents: an origin and two distinguishable recipients (D45). Every
 * recipient connects once; `recipient-b` leaves and reconnects inside the membership scenario of each carrier.
 */
export function createAlmConformance3AgentEntry(): HetznerDistributedManifestEntry {
    const scenarios = toAlmConformanceScenariosForAllCarriers('three-agent');
    return createBudgetedManifestEntry({
        filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[21],
        title: 'ALM conformance 3-agent',
        description:
            'ALM conformance three-peer family (the aggregated receipt, the retry to the missing recipient, the ' +
            'unknown ACK version, and the frozen audience after a recipient leaves) across ws, rtc, and ' +
            'rtc-with-ws-fallback carriers, with one sender and two recipients.',
        distributedRunId: 'hetzner-alm-conformance-3-agent',
        recipes: (['sender', 'receiver', 'recipient-b'] as const).map((role) =>
            toAlmConformanceCombinedRecipe(scenarios, role, 'three-agent')
        ),
        agentCount: 3,
        profiles: ['alm', 'conformance', '3-agent', 'extended'],
        live: true,
        targetAgentIds: ['controller-01', 'controller-02', 'controller-03'],
        targetPolicyMode: 'role-map',
        rolePattern: 'one-sender-two-recipients',
        mainline: false,
        diagnostic: false,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: {
            family: 'alm-conformance',
            carriers: [...ALM_CONFORMANCE_CARRIERS],
            scenarios: toAlmConformanceScenarioIds(scenarios)
        }
    });
}

function toAlmConformanceScenariosForAllCarriers(family: AlmConformanceFamily): readonly AlmConformanceScenario[] {
    const scenarios = ALM_CONFORMANCE_CARRIERS.flatMap((carrier) =>
        createAlmConformanceRecipes({
            group: HETZNER_DISTRIBUTED_MANIFEST_GROUP,
            carrier,
            typeId: ALM_CONFORMANCE_TYPE_ID,
            senderConnection: ALM_CONFORMANCE_SENDER_CONNECTION,
            receiverConnection: ALM_CONFORMANCE_RECEIVER_CONNECTION,
            deadlineMs: ALM_CONFORMANCE_DEADLINE_MS,
            laneFamilies: HOSTED_ALM_LANE_FAMILIES[family],
            principalIdsByRole: {}
        }).filter((scenario) => !isHetznerWithheldAlmScenario(scenario.scenarioKey, carrier))
    );
    // Receiver absence windows in ordinary scenarios must not consume the later reload specimen's TTL, and a block
    // whose sender closes reconnects it under its own limits, so nothing but another such block follows it.
    const isReconnecting = (scenario: AlmConformanceScenario) =>
        scenario.sender.commands.some((command) => command.kind === 'close');
    const isHoisted = (scenario: AlmConformanceScenario) =>
        scenario.scenarioId === 'delivery-reload' || isReconnecting(scenario);
    return [
        ...scenarios.filter((scenario) => scenario.scenarioId === 'delivery-reload'),
        ...scenarios.filter((scenario) => !isHoisted(scenario)),
        ...scenarios.filter(isReconnecting)
    ];
}

function isHetznerWithheldAlmScenario(scenarioKey: string, carrier: AlmConformanceCarrier): boolean {
    return HETZNER_WITHHELD_ALM_SCENARIOS.some((withheld) =>
        withheld.scenarioKey === scenarioKey && withheld.carriers.includes(carrier)
    );
}

export function toAlmConformanceCombinedRecipe(
    scenarios: readonly AlmConformanceScenario[],
    role: AlmConformanceRole,
    family: AlmConformanceFamily
): RallarBlackBoxTestRecipe {
    const checkpoints = scenarios.filter((scenario) => scenario.scenarioId === 'delivery-reload').flatMap(
        (scenario) => {
            const authored = toAlmReloadCheckpoints(toRoleRecipe(scenario, role).metadata?.almReloadCheckpoints);
            if (!authored) {
                throw new Error('Generated ALM reload recipe is missing its authored checkpoints.');
            }
            return authored.map((checkpoint) => ({ ...checkpoint }));
        }
    );
    // The two families run in one profile, so the three-agent recipes carry an identity of their own.
    const recipePrefix = family === 'three-agent' ? 'alm-conformance-3-agent' : 'alm-conformance';
    return {
        schemaVersion: 1,
        recipeId: `${recipePrefix}-${role}`,
        name: `ALM conformance ${role} across ws, rtc, and rtc-with-ws-fallback carriers`,
        continueOnFailure: false,
        metadata: {
            profile: 'alm-conformance',
            role,
            // The control server reads any checkpoint list, even an empty one, as a paired reload run of two roots.
            ...(checkpoints.length === 0 ? {} : { almReloadCheckpoints: checkpoints }),
            ...toCombinedReceiptRolesMetadata(scenarios, role)
        },
        commands: toAlmConformanceCombinedCommands(scenarios, role)
    };
}

/** A combined sender carries the receipt pins of every scenario, each naming the handle of its own send. */
function toCombinedReceiptRolesMetadata(
    scenarios: readonly AlmConformanceScenario[],
    role: AlmConformanceRole
): RallarBlackBoxTestRecord {
    const entries = scenarios.flatMap((scenario) => readAlmReceiptRolesEntries(toRoleRecipe(scenario, role)));
    return entries.length === 0 ? {} : { almReceiptRoles: entries.map((entry) => ({ ...entry })) };
}

function toRoleRecipe(scenario: AlmConformanceScenario, role: AlmConformanceRole): RallarBlackBoxTestRecipe {
    const recipe = toAlmConformanceRoleRecipe(scenario, role);
    if (recipe === undefined) {
        throw new Error(`Generated ALM scenario ${scenario.scenarioKey} declares no ${role} recipe.`);
    }
    return recipe;
}

/**
 * One ready scoped connection observes early frames while independent roles finish their absence windows. Only a
 * scenario's prologue requests are dropped for the shared one; a request inside a scenario is one of its steps.
 */
function toAlmConformanceCombinedCommands(
    scenarios: readonly AlmConformanceScenario[],
    role: AlmConformanceRole
): RallarBlackBoxTestRecipe['commands'] {
    const rtcScenario = scenarios.find((scenario) => scenario.sender.metadata?.carrier === 'rtc');
    if (rtcScenario === undefined) {
        throw new Error('Combined ALM recipes require an RTC scenario.');
    }
    const rtcPrologue = requireAlmCellParts(rtcScenario.partsByRole, rtcScenario.scenarioKey, role).prologue;
    const rtcConnect = rtcPrologue.find((command) => command.kind === 'rtc.connect');
    if (rtcConnect === undefined) {
        throw new Error(`Generated ALM scenario ${rtcScenario.scenarioKey} has no ${role} rtc.connect prologue.`);
    }
    const messageTypeIds = computeCombinedAlmMessageTypeIds(scenarios, role);
    const toConnect = (command: RallarBlackBoxTestRtcConnectCommand) =>
        toCombinedAlmConnect(command, rtcConnect.readiness, messageTypeIds);
    const prologue = rtcPrologue.filter((command) => command.kind === 'http.request' || command.kind === 'rtc.connect')
        .map((command) => command.kind === 'rtc.connect' ? toConnect(command) : command);
    return [
        ...prologue,
        ...scenarios.flatMap((scenario) =>
            toBarrieredScenarioCommands(
                scenario,
                role,
                toAlmCellPlacedBody(requireAlmCellParts(scenario.partsByRole, scenario.scenarioKey, role)).map((
                    command
                ) => command.kind === 'rtc.connect' ? toConnect(command) : command)
            )
        )
    ];
}

/**
 * The combined recipe runs every role at once, so only barriers order one role's block against another's (D62).
 * `start`: every role finished the previous scenario, so no ACK of it is still owed when a fault is armed.
 * `armed`: every role ran the arming run leading its block, its faults and its cue subscription, so the sender sends
 * into the faults and every cue reaches a role that listens.
 */
function toBarrieredScenarioCommands(
    scenario: AlmConformanceScenario,
    role: AlmConformanceRole,
    commands: readonly RallarBlackBoxTestCommand[]
): readonly RallarBlackBoxTestCommand[] {
    const { arming, rest } = toAlmCellArming(commands);
    const toBarrier = (phase: AlmCellBarrierPhase) =>
        toAlmCellBarrier({
            cellPrefix: toAlmCellCommandPrefix(toScenarioCarrier(scenario), scenario.scenarioKey),
            role,
            phase,
            timeoutMs: ALM_COMBINED_SCENARIO_BARRIER_TIMEOUT_MS,
            participants: undefined
        });
    return [toBarrier('start'), ...arming, toBarrier('armed'), ...rest];
}

/** A scenario names no carrier of its own; its recipes' metadata does. */
function toScenarioCarrier(scenario: AlmConformanceScenario): AlmConformanceCarrier {
    const carrier = ALM_CONFORMANCE_CARRIERS.find((candidate) => candidate === scenario.sender.metadata?.carrier);
    if (carrier === undefined) {
        throw new Error(`Generated ALM scenario ${scenario.scenarioKey} is missing its carrier metadata.`);
    }
    return carrier;
}

/**
 * A new sender document must recover the shared RTC-ready subscription before later mixed-carrier work. The topic
 * selector hears every type on WS; RTC inbox callbacks are registered per type, so the connect also lists them.
 */
function toCombinedAlmConnect(
    command: RallarBlackBoxTestRtcConnectCommand,
    readiness: RallarBlackBoxTestRtcConnectCommand['readiness'],
    messageTypeIds: readonly string[]
): RallarBlackBoxTestRtcConnectCommand {
    return {
        ...command,
        transport: 'messages.rtc',
        readiness,
        rallar: { ...command.rallar, messageSelector: { topicId: 'room.alm-conformance' }, messageTypeIds }
    };
}

/** Control types are absent on purpose: a raw `messages.control` ACK is the origin's refusal to observe, not a harness subscription (the RTC inbox map replaces, never adds, a callback per type). */
function computeCombinedAlmMessageTypeIds(
    scenarios: readonly AlmConformanceScenario[],
    role: AlmConformanceRole
): readonly string[] {
    const typeIds = scenarios.flatMap((scenario) => toRoleRecipe(scenario, role).commands.flatMap(toScenarioTypeIds));
    return [...new Set(typeIds)].sort();
}

function toScenarioTypeIds(command: RallarBlackBoxTestCommand): readonly string[] {
    if (command.kind === 'rtc.connect') {
        const typeId = command.rallar?.typeId;
        return typeof typeId === 'string' ? [typeId] : [];
    }
    if (isRallarBlackBoxTestMessagesSendCommand(command) || command.kind === 'messages.received') {
        return [command.typeId];
    }
    return [];
}

function toAlmConformanceScenarioIds(
    scenarios: readonly AlmConformanceScenario[]
): readonly string[] {
    return [...new Set(scenarios.map((scenario) => scenario.scenarioId))];
}
