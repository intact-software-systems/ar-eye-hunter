import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FOUR_ROLE_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmCellResettle,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import {
    SUBSCRIPTION_COMMAND_TIMEOUT_MS,
    SUBSCRIPTION_PHASE_MS
} from '../../granted-topic/subscription-phase-budgets.ts';
import { toTopicGrantCommand } from '../../granted-topic/to-topic-grant-command.ts';
import { toReadPollCommand } from '../../poll/alm-conformance-poll-commands.ts';
import { toSiblingLeavingCueCommands, toSiblingSessionGoneCommands } from './to-sibling-left-commands.ts';
import {
    TOPIC_SUBSCRIPTION_CARRIERS,
    TOPIC_SUBSCRIPTION_SELECTOR,
    toProductSocketCommand,
    toSubscribeCommand,
    toSubscriptionRowsCommand,
    toTokenReadCommand,
    toUnsubscribeCommands
} from './topic-subscription-commands.ts';
import {
    toGenerationChangePollCommand,
    toPresenceGenerationPollCommand
} from './topic-subscription-generation-polls.ts';
import {
    toConfirmedCueWait,
    toCueListenCommands,
    toCueSendCommands,
    toCueWait,
    toEndedReceiptCommands,
    toPublicationWait,
    toPublishCommands,
    toPublishUntilConfirmedCommands
} from './topic-subscription-publications.ts';

/**
 * Revoke while disconnected: the sibling says it leaves, its product socket drops, and a probe publishes until the
 * receiver alone is expected; `publication-1` leaves while the socket is down, and the receiver then revokes the
 * principal's `subscribe` (it keeps `publish`) and says so; `publication-2` follows. The reopened socket's re-assertion
 * is refused. The receiver receives both, the sibling neither, and neither receipt confirms the sibling. A clean close
 * removes the sibling's live generation at once, so no dispatch is held for it: the held-dispatch revocation is proven
 * server-side by `apps/api-v1/test/services/ws-room-granted-delivery.test.ts`.
 *
 * The departure and the reopen each change the room's sessions, which re-plans its layout, so the sender's page can
 * hold a layout or a revoke another page does not hold yet, and that page would refuse the next probe or publication
 * as not yet in sync and admit it only once it refreshed. So in the lane the cell re-settles the room twice. Once the
 * sender saw the sibling's session leave the room, every remaining role re-settles before `probe-receiver-alone`; the
 * sibling, whose closed socket lets its page apply nothing the room moves on to, takes no part. Its leaving cue is
 * acknowledged by every page before its socket closes, which is why publisher-b listens for cues. Once the revoke
 * committed and the room's snapshot names the sibling's reopened socket, every role re-settles before `publication-2`.
 * Each time the receiver polls until the room settled and every page applies the room's head. A cell created without a
 * barriered settle does none of it: its sender only hears the `revoked` cue and applies no head, so its snapshot may
 * still freeze the sibling into `publication-2`, and what the cell asserts after the reopen holds either way. The
 * sibling reopens only once the revoke deleted its row and its re-assertion is refused, so it delivers neither
 * publication and confirms no copy, whether or not one is addressed to it. Nothing after the reopen reads a repair, an
 * exact recipient list or an ordering position: the receiver's arrival waits hold whichever route its copy took, and
 * the receipts, read once each handle ended, are judged only on whether they confirm the sibling.
 */
export const subscriptionRevokeDisconnected: AlmConformanceScenarioDefinition = {
    scenarioId: 'subscription-revoke-disconnected',
    scenarioKey: 'subscription-revoke-disconnected',
    tags: FULL_TAGS,
    carriers: TOPIC_SUBSCRIPTION_CARRIERS,
    roles: ALM_CONFORMANCE_FOUR_ROLE_ROLES,
    laneFamily: 'four-role',
    principalRoles: ['receiver', 'publisher-b', 'sender'],
    messageSelector: TOPIC_SUBSCRIPTION_SELECTOR,
    startGrants: [
        { grantee: 'receiver', publish: false, subscribe: true },
        { grantee: 'publisher-b', publish: false, subscribe: false },
        { grantee: 'sender', publish: true, subscribe: true }
    ],
    unconfirmedReceiptRole: 'sibling',
    resettles: [{
        name: 'left',
        change: 'replan',
        departed: 'sibling',
        after: { sender: 'sibling-session-gone', receiver: 'subscribe-receiver' }
    }, {
        name: 'reopen',
        change: 'replan',
        after: { receiver: 'cue-revoked-sent', sender: 'cue-revoked-received', sibling: 'reopened-presence' }
    }],
    toSenderCommands: (producer) =>
        producer.role === 'sender' ? toPublisherCommands(producer) : toCueListenCommands(producer),
    toRecipientCommands: (recipient) =>
        recipient.role === 'receiver' ? toOwnerCommands(recipient) : toDroppedSubscriberCommands(recipient)
};

/**
 * The sender reads both receipts once each publication's handle has ended, so no later confirmation can change them;
 * the lane joins them to the sibling's session.
 */
const SUBSCRIPTION_REVOKE_DISCONNECTED_PUBLICATIONS = ['publication-1', 'publication-2'] as const;

function toOwnerCommands(owner: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toSubscribeCommand(owner, 'receiver'),
        toPublicationWait(owner, 'publication-1', false),
        toTopicGrantCommand({
            step: owner,
            scope: 'cell',
            operation: 'revoke',
            grantee: 'sender',
            publish: false,
            subscribe: true
        }),
        ...toCueSendCommands(owner, 'revoked'),
        toPublicationWait(owner, 'publication-2', false),
        ...toUnsubscribeCommands(owner, 'receiver')
    ];
}

/**
 * The revoke deletes the sibling's row, which its own read observes while its socket is down; only then does it
 * reopen, so its re-assertion meets the revoked grant. The reopened socket re-asserts the session's room presence
 * through the page's room recovery, after the reopen returned, so the sibling reads the room's snapshot until a
 * presence names its new socket's generation: the room's presence summary holds the reopen.
 */
function toDroppedSubscriberCommands(sibling: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    if (sibling.role !== 'sibling') {
        return [];
    }
    return [
        ...toCueListenCommands(sibling),
        toSubscribeCommand(sibling, 'sibling'),
        toTokenReadCommand(sibling, 'tokens-before-drop'),
        toConfirmedCueWait(sibling, 'probe-two-subscribers'),
        ...toSiblingLeavingCueCommands(sibling),
        toProductSocketCommand(sibling, 'close'),
        toReadPollCommand({
            step: sibling,
            name: 'rows-revoked',
            phaseMs: SUBSCRIPTION_PHASE_MS,
            commandTimeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS,
            reads: [{ name: 'read', read: (readName) => toSubscriptionRowsCommand(sibling, readName) }],
            facts: [{
                name: 'rows-revoked-empty',
                source: { read: 'read', field: 'body.subscriptions' },
                operator: 'length',
                expected: 0
            }]
        }),
        toProductSocketCommand(sibling, 'reopen'),
        toGenerationChangePollCommand({
            step: sibling,
            name: 'reasserted',
            before: 'tokens-before-drop',
            status: 'refused'
        }),
        toTokenReadCommand(sibling, 'tokens-after-reopen'),
        toPresenceGenerationPollCommand({ step: sibling, name: 'reopened-presence', tokens: 'tokens-after-reopen' }),
        toPublicationWait(sibling, 'publication-1', true),
        toPublicationWait(sibling, 'publication-2', true)
    ];
}

function toPublisherCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toCueListenCommands(sender),
        ...toPublishUntilConfirmedCommands({
            step: sender,
            name: 'probe-two-subscribers',
            confirmations: 2,
            outsideAudience: 0,
            kind: 'probe'
        }),
        ...toSiblingSessionGoneCommands(sender),
        ...toPublishUntilConfirmedCommands({
            step: sender,
            name: 'probe-receiver-alone',
            confirmations: 1,
            outsideAudience: 0,
            kind: 'probe'
        }),
        ...toPublishCommands(sender, 'publication-1'),
        toCueWait(sender, 'revoked'),
        ...toPublishCommands(sender, 'publication-2'),
        ...SUBSCRIPTION_REVOKE_DISCONNECTED_PUBLICATIONS.flatMap((publication) =>
            toEndedReceiptCommands(sender, publication)
        )
    ];
}
