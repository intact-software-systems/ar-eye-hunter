import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../alm-conformance-roles.ts';
import { FULL_TAGS, type AlmConformanceScenarioDefinition } from '../../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toPrincipalPlaceholder } from '../../resolve-alm-conformance-principals.ts';
import { toRewritingPublisherCommands, UNRECEIPTED_DELIVERY } from '../granted-rtc/rtc-publication-commands.ts';
import { REFUSING_MEMBERS, toRefusingMemberCommands } from './to-refusing-member-commands.ts';

/**
 * An ordinary room send asking no receipt: once the sender's snapshot names its own key, its page names each frame it
 * signed as recipient-b's, that member's live session and its registered key, so the receiver and recipient-b each
 * find the key and drop the frame for its signature, `unauthorized: invalid-signature`, and neither delivers it.
 */
export const roomRtcForgedSender: AlmConformanceScenarioDefinition = {
    scenarioId: 'room-rtc-forged-sender',
    scenarioKey: 'room-rtc-forged-sender',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('room-rtc-forged-sender'),
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    principalRoles: ['sender', 'recipient-b'],
    toSenderCommands: (sender) =>
        toRewritingPublisherCommands({
            publisher: sender,
            rewrite: { forgeSender: { principal: toPrincipalPlaceholder('recipient-b') } },
            delivery: UNRECEIPTED_DELIVERY,
            watchers: REFUSING_MEMBERS
        }),
    toRecipientCommands: (recipient) =>
        toRefusingMemberCommands(recipient, ALM_CARRIER_MATRIX['frame-with-forged-sender'].cells.rtc.outcome.code)
};
