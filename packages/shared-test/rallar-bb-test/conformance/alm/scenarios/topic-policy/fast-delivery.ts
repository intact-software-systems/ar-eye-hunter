import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toObserveCommand, toResultAssertion, toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toAudiencePayload, toSelfAbsenceCommand } from '../../alm-conformance-receipt-commands.ts';
import { toPayloadWait, toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceMessageStepInput,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';
import { toPrincipalPlaceholder } from '../../resolve-alm-conformance-principals.ts';

const FAST_MESSAGE_CELLS = ALM_CARRIER_MATRIX['fast-message'].cells;

/** Whom a send of the cell names, which its payload says so that each arrival is told from the other. */
type FastAudience = 'room' | 'receiver';

/** The sends that reach each recipient, by the audience they name. */
const ARRIVALS = {
    receiver: ['room', 'receiver'],
    'recipient-b': ['room']
} as const satisfies Readonly<Record<string, readonly FastAudience[]>>;

/**
 * The sender sends a fast message to its room and another to the receiver alone, on the topic the lane's API server lets
 * pass one (`RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`). Where the strategy allows WS, each leaves in one WS attempt and
 * reaches whom it names once. Over `rtc` the page refuses both before any attempt, and nobody receives one. With the
 * lane's pages on an API process each (`RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER`) the lane also reads from the processes that
 * the messages came over the links between them.
 */
export const fastDelivery: AlmConformanceScenarioDefinition = {
    scenarioId: 'fast-delivery',
    scenarioKey: 'fast-delivery',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('fast-delivery'),
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    topic: 'fast',
    principalRoles: ['receiver'],
    toSenderCommands: (sender) => [
        ...toFastSendCommands({ ...sender, index: 1 }, 'room'),
        ...toFastSendCommands({ ...sender, index: 2 }, 'receiver'),
        toSelfAbsenceCommand(sender)
    ],
    toRecipientCommands: toFastRecipientCommands
};

function toFastSendCommands(
    step: AlmConformanceMessageStepInput,
    audience: FastAudience
): readonly RallarBlackBoxTestCommand[] {
    const { outcome } = FAST_MESSAGE_CELLS[step.input.carrier];
    const state = outcome.kind === 'refused' ? 'rejected' : 'transport-accepted';
    // Over `ws` too a delivered send is one WS attempt, the fact a send the fallback strategy routes there states.
    const facts = toAlmCarrierOutcomeFacts(
        outcome.kind === 'delivered' ? { kind: 'handed-to-ws', at: 'routing' } : outcome
    );
    return [
        toSendCommand({
            ...step,
            payload: toFastPayload(step, audience),
            delivery: {
                reliability: 'fast',
                ack: 'none',
                ...(audience === 'room' ? {} : { recipientPrincipalIds: [toPrincipalPlaceholder(audience)] })
            }
        }),
        toObserveCommand({ ...step, state }),
        ...facts.map(([name, field, operator, expected]) =>
            toResultAssertion({
                step,
                name: `assert-${name}-${step.index}`,
                resultName: `observe-${state}-${step.index}`,
                field,
                operator,
                expected
            })
        )
    ];
}

function toFastRecipientCommands(recipient: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    if (FAST_MESSAGE_CELLS[recipient.input.carrier].outcome.kind === 'refused') {
        return [toReceivedCommand({ ...recipient, index: 1, count: 1, absent: true })];
    }
    const audiences = ARRIVALS[recipient.role === 'recipient-b' ? 'recipient-b' : 'receiver'];
    const count = audiences.length;
    return [
        ...audiences.map((audience) =>
            toPayloadWait({
                step: recipient,
                name: `received-for-${audience}`,
                payload: toFastPayload(recipient, audience),
                absent: false
            })
        ),
        toReceivedCommand({ ...recipient, index: count, count, absent: false }),
        toReceivedCommand({ ...recipient, index: count + 1, count: count + 1, absent: true })
    ];
}

function toFastPayload(step: AlmConformanceStepInput, audience: FastAudience): Readonly<Record<string, string>> {
    return { ...toAudiencePayload(step), audience };
}
