import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toOrderingPositionWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toAdmissionCommands, toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toOrderingKey, toReachedCommands } from '../../alm-conformance-ordering-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
import { toPrincipalPlaceholder } from '../../resolve-alm-conformance-principals.ts';
import {
    toOwnKeyGateCommands,
    toRefusedFrameCommands,
    toRewritingPublisherCommands
} from '../granted-rtc/rtc-publication-commands.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait,
    toPublicationPayload,
    toPublicationWait
} from '../topic-subscription/topic-subscription-publications.ts';

/** The origin's one ordered publication, named apart from the forged copies' `publication`. */
const ORIGIN_PUBLICATION = 'origin';

/**
 * S2 as D759 states it: recipient-b forges the origin's ordered track unsigned. Once its snapshot names its own key, its
 * page names each frame it signed on the cell's ordering key as the sender's, that member's live session, and deletes
 * the proof, so each forged copy states the origin's id and the next sequence of the origin's track, the first of them
 * sequence 1, asking no receipt. The receiver drops each for its missing proof and cues, and cues again once its window
 * for a delivered forged copy closed; recipient-b then releases its rewrite and cues, and only then does the sender,
 * its own key named, publish sequence 1 of that track asking a `receiver` receipt. The forged copy reached the receiver
 * first, yet the origin's own copy ends `acknowledged`, and the receiver enters the track at it, prior 0, with no
 * omission, and never delivers a forged copy.
 */
export const roomRtcForgedOrderedSequence: AlmConformanceScenarioDefinition = {
    scenarioId: 'room-rtc-forged-ordered-sequence',
    scenarioKey: 'room-rtc-forged-ordered-sequence',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('room-rtc-forged-ordered-sequence'),
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    hopOrdering: HOP_ORDERED,
    principalRoles: ['sender', 'recipient-b'],
    toSenderCommands: toOriginCommands,
    toRecipientCommands: (recipient) =>
        recipient.role === 'receiver' ? toOrderedReceiverCommands(recipient) : toForgerCommands(recipient)
};

/** The forger publishes unsigned, asking no receipt, on the origin's track until the receiver refused a forged copy. */
function toForgerCommands(forger: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toRewritingPublisherCommands({
            publisher: forger,
            rewrite: { forgeUnsignedSender: { principal: toPrincipalPlaceholder('sender') } },
            delivery: { ack: 'none', reliability: 'at-least-once', orderingKey: toOrderingKey(forger) },
            watchers: ['receiver']
        }),
        ...toCueSendCommands(forger, 'released')
    ];
}

/** Once the forger released its rewrite, the origin sends sequence 1 of its track and reads it acknowledged. */
function toOriginCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const origin = { ...sender, index: 1 };
    return [
        ...toCueListenCommands(sender),
        ...toOwnKeyGateCommands(sender),
        toCueWait(sender, 'released'),
        toSendCommand({
            ...origin,
            payload: toPublicationPayload(sender, ORIGIN_PUBLICATION, 'publication'),
            delivery: { ack: 'receiver', reliability: 'at-least-once', orderingKey: toOrderingKey(sender), seq: 1 }
        }),
        ...toAdmissionCommands(origin),
        ...toReachedCommands(origin)
    ];
}

/**
 * The receiver refuses a forged copy for its missing proof and delivers none, then receives the origin's publication
 * and enters the origin's track at it: the track's key names the origin's peer id, which the receiver reads from that
 * arrival.
 */
function toOrderedReceiverCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const arrival = toPublicationWait(receiver, ORIGIN_PUBLICATION, false);
    const track = `${toOrderingKey(receiver)}:{resultCache.${arrival.commandId}.value.event.payload.senderId}`;
    return [
        ...toCueListenCommands(receiver),
        ...toRefusedFrameCommands(receiver, ALM_CARRIER_MATRIX['frame-without-proof'].cells.rtc.outcome.code),
        arrival,
        toOrderingPositionWait(receiver, { name: 'entered-origin', status: 'entered', priorSeq: 0, track }),
        toOrderingPositionWait(receiver, { name: 'no-omitted', status: 'omitted', track, absent: true })
    ];
}
