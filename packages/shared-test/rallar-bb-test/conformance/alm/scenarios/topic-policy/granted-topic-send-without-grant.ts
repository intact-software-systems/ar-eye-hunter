import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toVerdictCommands } from '../../alm-conformance-receipt-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { ALM_CONFORMANCE_GRANTED_TOPIC_ID } from '../../alm-conformance-step-identities.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';
import { toAlmCellPrincipalStartCommands } from '../../granted-topic/to-alm-cell-start-state.ts';
import { toGrantAppliedHeadCommands } from '../../granted-topic/to-grant-applied-head-commands.ts';

/**
 * A7 row 1. The receiver, which owns the room, revokes every permission of its own on the topic the lane's server
 * declares granted, waits until its page applied the revoke, and sends once on that topic through the raw lane: its
 * connect declares no granted selector, so the send's channel is a members one, and only the advertised policy makes
 * the topic granted. The page refuses it `no-publish-grant` before any carrier attempt, and the sender page receives
 * no copy. The revoke is a step of the cell's body, written by the start state's own per-principal sequence, so the
 * claim does not rest on an earlier cell having left the receiver without `publish`.
 */
export const grantedTopicSendWithoutGrant: AlmConformanceScenarioDefinition = {
    scenarioId: 'granted-topic-send-without-grant',
    scenarioKey: 'granted-topic-send-without-grant',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('granted-topic-send-without-grant'),
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    principalRoles: ['receiver'],
    toSenderCommands: (sender) => [toReceivedCommand({ ...sender, index: 1, count: 1, absent: true })],
    toRecipientCommands: toUngrantedSendCommands
};

function toUngrantedSendCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const send = toSendCommand({
        ...receiver,
        index: 1,
        payload: { marker: receiver.scenarioKey, carrier: receiver.input.carrier },
        delivery: { ack: 'none', reliability: 'best-effort' }
    });
    return [
        ...toAlmCellPrincipalStartCommands(
            receiver,
            { grantee: 'receiver', publish: false, subscribe: false },
            'until-accepted'
        ),
        ...toGrantAppliedHeadCommands(receiver, 'revoke-head'),
        { ...send, topicId: ALM_CONFORMANCE_GRANTED_TOPIC_ID },
        ...toVerdictCommands(
            receiver,
            'rejected',
            toAlmCarrierOutcomeFacts(
                ALM_CARRIER_MATRIX['granted-topic-send-without-grant-row'].cells[receiver.input.carrier].outcome
            )
        )
    ];
}
