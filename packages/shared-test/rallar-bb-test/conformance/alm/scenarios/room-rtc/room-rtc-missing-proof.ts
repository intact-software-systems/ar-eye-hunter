import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../alm-conformance-roles.ts';
import { FULL_TAGS, type AlmConformanceScenarioDefinition } from '../../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toRewritingPublisherCommands, UNRECEIPTED_DELIVERY } from '../granted-rtc/rtc-publication-commands.ts';
import { REFUSING_MEMBERS, toRefusingMemberCommands } from './to-refusing-member-commands.ts';

/**
 * An ordinary room send, on the members topic with no grant, asking no receipt: once the sender's snapshot names its
 * own key, its page deletes the proof from each frame it signed, and the receiver and recipient-b each drop it
 * `unauthorized: missing-proof` and deliver nothing.
 */
export const roomRtcMissingProof: AlmConformanceScenarioDefinition = {
    scenarioId: 'room-rtc-missing-proof',
    scenarioKey: 'room-rtc-missing-proof',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('room-rtc-missing-proof'),
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    principalRoles: ['sender'],
    toSenderCommands: (sender) =>
        toRewritingPublisherCommands({
            publisher: sender,
            rewrite: 'strip-proof',
            delivery: UNRECEIPTED_DELIVERY,
            watchers: REFUSING_MEMBERS
        }),
    toRecipientCommands: (recipient) =>
        toRefusingMemberCommands(recipient, ALM_CARRIER_MATRIX['frame-without-proof'].cells.rtc.outcome.code)
};
