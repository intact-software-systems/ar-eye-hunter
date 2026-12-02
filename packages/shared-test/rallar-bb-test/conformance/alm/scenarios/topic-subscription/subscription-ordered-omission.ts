import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toNoRepairRequestWaits } from '../../alm-conformance-repair-waits.ts';
import { ALM_CONFORMANCE_FOUR_ROLE_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toGrantAppliedHeadCommands } from '../../granted-topic/to-grant-applied-head-commands.ts';
import { toTopicGrantCommand } from '../../granted-topic/to-topic-grant-command.ts';
import { toOrderedTrackRefillPause } from '../../to-ordered-track-rate-commands.ts';
import {
    computeUnelectedOutsideCount,
    PRODUCERS_START_GRANTS,
    TOPIC_SUBSCRIPTION_CARRIERS,
    TOPIC_SUBSCRIPTION_SELECTOR,
    toSubscribeCommand,
    toUnsubscribeAfterRevokeCommands,
    toUnsubscribeCommands
} from './topic-subscription-commands.ts';
import {
    toElectionAppliedCueCommands,
    toElectionAppliedCueWaitCommands,
    toOrderedAbsenceWaits,
    toOrderedArrivalWaits,
    toOrderedConfirmedCueWaits,
    toOrderedPositionWaits,
    toOrderedPublishCommands,
    toReadinessProbeCommands
} from './topic-subscription-ordered-publications.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from './topic-subscription-publications.ts';

/** The sibling's election after the re-grant: a new one, its first ended by the revoke. */
const REGRANTED_SUBSCRIPTION = 'sibling-regranted';

/** The sibling's cue that its new election is active, which the receiver applies before the producers publish `p5`. */
const RESUBSCRIBED = 'resubscribed';

/**
 * An exclusion reads as an omission, never as loss. The sibling elects at the start and receives `p1` and `p2` of
 * each producer's track; the receiver then revokes the sender principal's `subscribe` alone (D492), so the sibling is
 * outside the audience of `p3` and `p4` on every carrier and witnesses neither. Once the receiver grants it back, the
 * sibling elects anew and receives `p5`, whose record names the sibling's prior `2`: an omission, with no gap NACK and
 * no repair request. The receiver receives all five; each publication's receipt holds the count identity.
 */
export const subscriptionOrderedOmission: AlmConformanceScenarioDefinition = {
    scenarioId: 'subscription-ordered-omission',
    scenarioKey: 'subscription-ordered-omission',
    tags: FULL_TAGS,
    carriers: TOPIC_SUBSCRIPTION_CARRIERS,
    roles: ALM_CONFORMANCE_FOUR_ROLE_ROLES,
    laneFamily: 'four-role',
    principalRoles: ['receiver', 'publisher-b', 'sender'],
    messageSelector: TOPIC_SUBSCRIPTION_SELECTOR,
    startGrants: PRODUCERS_START_GRANTS,
    toSenderCommands: toProducerCommands,
    toRecipientCommands: (recipient) =>
        recipient.role === 'receiver' ? toOwnerCommands(recipient) : toExcludedSubscriberCommands(recipient)
};

/**
 * Over RTC the other producer, unelected, is frozen into each copy. While the sender principal holds no `subscribe`,
 * neither the sibling nor the sender's page is: the sender's copy freezes in publisher-b alone, publisher-b's nobody.
 * Over RTC a copy freezes the live sessions whose principal holds `subscribe` in the producer's own snapshot, so each
 * producer applies the head that carries the revoke before `p3` and the head that carries the re-grant before `p5`;
 * the receiver's cue that it applied the sibling's new election follows the re-grant's commit. Over ws the server
 * decides the audience; the producer applies both heads there too, so every carrier publishes from the same snapshot.
 * Each of `p3` to `p5`, past the shipped burst of the ordered track rate, follows a refill of the producer's track
 * bucket, paused right after the publication before it, so the rate refuses none.
 */
function toProducerCommands(producer: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const subscribed = { step: producer, confirmations: 2, outsideAudience: computeUnelectedOutsideCount(producer, 1) };
    const revoked = {
        step: producer,
        confirmations: 1,
        outsideAudience: computeUnelectedOutsideCount(producer, producer.role === 'sender' ? 1 : 0)
    };
    return [
        ...toCueListenCommands(producer),
        ...toReadinessProbeCommands(producer, subscribed.confirmations, subscribed.outsideAudience),
        ...toOrderedPublishCommands({ ...subscribed, publication: 1 }),
        ...toOrderedPublishCommands({ ...subscribed, publication: 2 }),
        toOrderedTrackRefillPause(producer, 'p3'),
        toCueWait(producer, 'revoked'),
        ...toGrantAppliedHeadCommands(producer, 'revoke-head'),
        ...toOrderedPublishCommands({ ...revoked, publication: 3 }),
        toOrderedTrackRefillPause(producer, 'p4'),
        ...toOrderedPublishCommands({ ...revoked, publication: 4 }),
        toOrderedTrackRefillPause(producer, 'p5'),
        ...toElectionAppliedCueWaitCommands(producer, RESUBSCRIBED, 'held'),
        ...toGrantAppliedHeadCommands(producer, 'regrant-head'),
        ...toOrderedPublishCommands({ ...subscribed, publication: 5 }),
        ...toNoRepairRequestWaits(producer)
    ];
}

/**
 * Each grant change waits for both producers' publications before it. The revoke's delta reaches the receiver, which wrote it,
 * before its cue, and each producer, which reads the room's head after that cue, before it publishes `p3`. The
 * sibling's new election reaches the receiver before its cue lets the producers publish `p5`.
 */
function toOwnerCommands(owner: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toCueListenCommands(owner),
        toSubscribeCommand(owner, 'receiver'),
        ...toOrderedArrivalWaits(owner, [1, 2]),
        ...toOrderedConfirmedCueWaits(owner, 2),
        toTopicGrantCommand({
            step: owner,
            scope: 'cell',
            operation: 'revoke',
            grantee: 'sender',
            publish: false,
            subscribe: true
        }),
        ...toGrantAppliedHeadCommands(owner, 'revoke-head'),
        ...toCueSendCommands(owner, 'revoked'),
        ...toOrderedArrivalWaits(owner, [3, 4]),
        ...toOrderedConfirmedCueWaits(owner, 4),
        toTopicGrantCommand({
            step: owner,
            scope: 'cell',
            operation: 'grant',
            grantee: 'sender',
            publish: false,
            subscribe: true
        }),
        ...toCueSendCommands(owner, 'regranted'),
        ...toElectionAppliedCueCommands(owner, RESUBSCRIBED, 'held'),
        ...toOrderedArrivalWaits(owner, [5]),
        ...toOrderedConfirmedCueWaits(owner, 5),
        ...toUnsubscribeCommands(owner, 'receiver')
    ];
}

/**
 * The page keeps its election of the topic until a renewal is refused or its last token is released, the server's
 * revoke notwithstanding, and a further token joins a held election with no request of its own; so the sibling
 * releases its first election before it elects anew, and its new election is active at the server before it lets the
 * producers publish `p5`. The first election ends `refused` when a 20 s renewal fell inside the revoke window, else
 * `lapsed` by the release; either way the first election is over before the sibling elects anew.
 */
function toExcludedSubscriberCommands(sibling: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toCueListenCommands(sibling),
        toSubscribeCommand(sibling, 'sibling'),
        ...toOrderedArrivalWaits(sibling, [1, 2]),
        toCueWait(sibling, 'regranted'),
        ...toUnsubscribeAfterRevokeCommands(sibling, 'sibling'),
        toSubscribeCommand(sibling, REGRANTED_SUBSCRIPTION),
        ...toCueSendCommands(sibling, RESUBSCRIBED),
        ...toOrderedArrivalWaits(sibling, [5]),
        ...toOrderedPositionWaits({
            step: sibling,
            arrival: 5,
            positions: [{ publication: 5, status: 'omitted', priorSeq: 2 }]
        }),
        ...toOrderedAbsenceWaits(sibling, [3, 4]),
        ...toOrderedConfirmedCueWaits(sibling, 5),
        ...toUnsubscribeCommands(sibling, REGRANTED_SUBSCRIPTION)
    ];
}
