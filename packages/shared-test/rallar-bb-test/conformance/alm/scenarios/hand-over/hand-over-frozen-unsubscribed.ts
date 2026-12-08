import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toRtcDropFaultCommand } from '../../alm-conformance-fault-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toGrantedRtcOwnerCommands, toRtcAdmittedWait } from '../granted-rtc/granted-rtc-commands.ts';
import { LISTENER_AND_PUBLISHER_START_GRANTS } from '../granted-rtc/granted-rtc-start-grants.ts';
import {
    TOPIC_SUBSCRIPTION_SELECTOR,
    toUnsubscribeCommands
} from '../topic-subscription/topic-subscription-commands.ts';
import { toReadinessProbeCommands } from '../topic-subscription/topic-subscription-ordered-publications.ts';
import {
    toConfirmedCueWait,
    toCueListenCommands,
    toPublicationWait,
    toPublishOnceCommands
} from '../topic-subscription/topic-subscription-publications.ts';
import { toPublicationHandedOverToWsAssertions } from './hand-over-commands.ts';

const PUBLICATION = 'publication';

/**
 * B6: a frozen recipient that never subscribes, handed over to WS, ends outside the receipt as it does over RTC.
 * Recipient-b holds `subscribe` but takes no election, so the sender's grant-narrowed audience freezes it in beside the
 * subscribed receiver. A probe over RTC first reaches both, recipient-b answering `not-subscribed`, so the publication
 * leaves to an audience that is ready. The sender's RTC leg then drops the publication until it hands over to WS after
 * its third `not-ready` attempt (D56). The WS server's subscription narrowing leaves recipient-b out of the copy, and
 * its dequeue records recipient-b, connected in the room, outside the receipt: the receipt expects both, the receiver
 * confirms, recipient-b ends outside and the handle reads `acknowledged`. Recipient-b never receives the publication.
 */
export const handOverFrozenUnsubscribed: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-frozen-unsubscribed',
    scenarioKey: 'hand-over-frozen-unsubscribed',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    principalRoles: ['receiver', 'recipient-b', 'sender'],
    messageSelector: TOPIC_SUBSCRIPTION_SELECTOR,
    startGrants: [...LISTENER_AND_PUBLISHER_START_GRANTS, { grantee: 'recipient-b', publish: false, subscribe: true }],
    toSenderCommands: toFrozenUnsubscribedSenderCommands,
    toRecipientCommands: (recipient) =>
        recipient.role === 'receiver'
            ? toSubscribedReceiverCommands(recipient)
            : toUnsubscribedRecipientCommands(recipient)
};

function toFrozenUnsubscribedSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toReadinessProbeCommands(sender, 1, 1),
        toRtcDropFaultCommand(sender, `hold-${PUBLICATION}`, 'until-cleared'),
        ...toPublishOnceCommands({
            step: sender,
            name: PUBLICATION,
            confirmations: 1,
            outsideAudience: 1,
            kind: 'publication'
        }),
        toRtcDropFaultCommand(sender, `release-${PUBLICATION}`, 0),
        ...toPublicationHandedOverToWsAssertions(sender, PUBLICATION)
    ];
}

/** The receiver elects itself, receives the handed-over publication over WS and holds its election until it confirmed. */
function toSubscribedReceiverCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toGrantedRtcOwnerCommands(receiver),
        toPublicationWait(receiver, PUBLICATION, false),
        toConfirmedCueWait(receiver, PUBLICATION),
        ...toUnsubscribeCommands(receiver, 'receiver')
    ];
}

/** Recipient-b answers the probe `not-subscribed` over RTC and never receives the publication. */
function toUnsubscribedRecipientCommands(recipient: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toCueListenCommands(recipient),
        toRtcAdmittedWait(recipient),
        toConfirmedCueWait(recipient, PUBLICATION),
        toPublicationWait(recipient, PUBLICATION, true)
    ];
}
