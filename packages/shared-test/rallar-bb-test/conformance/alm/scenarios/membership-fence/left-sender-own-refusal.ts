import type { ALAckMode } from '@shared/al-contracts/al-contract.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, NON_EXPIRING_TTL_MS } from '../../alm-conformance-budgets.ts';
import { toObserveCommand, toResultAssertion, toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';

/** The two sends, by index: one that asked a receipt and one that asked none. */
const SENDS: readonly Readonly<{ index: number; ack: ALAckMode; }>[] = [
    { index: 1, ack: 'receiver' },
    { index: 2, ack: 'none' }
];

/**
 * `fenced-rejection`'s RTC sibling (D1104). The sender leaves the group through its own page, so the page holds its
 * leave's answer, then sends to the room twice, once asking a receipt and once not. Its own room authority reads its
 * member `left` and refuses each send `unauthorized` before any carrier attempt, so under the fallback strategy WS
 * takes neither. Neither recipient receives either.
 */
export const leftSenderOwnRefusal: AlmConformanceScenarioDefinition = {
    scenarioId: 'left-sender-own-refusal',
    scenarioKey: 'left-sender-own-refusal',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('left-sender-own-refusal'),
    roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
    laneFamily: 'three-agent',
    toSenderCommands: toLeftSenderCommands,
    toRecipientCommands: (recipient) => [toReceivedCommand({ ...recipient, index: 1, count: 1, absent: true })]
};

function toLeftSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        { kind: 'rooms.leave', commandId: toCommandId(sender, 'leave-room') },
        toResultAssertion({
            step: sender,
            name: 'assert-left',
            resultName: 'leave-room',
            field: 'memberStatus',
            operator: 'equals',
            expected: 'left'
        }),
        ...SENDS.flatMap(({ index, ack }) => toRefusedSendCommands(sender, index, ack))
    ];
}

function toRefusedSendCommands(
    sender: AlmConformanceStepInput,
    index: number,
    ack: ALAckMode
): readonly RallarBlackBoxTestCommand[] {
    const refusal = ALM_CARRIER_MATRIX['left-sender-send'].cells[sender.input.carrier];
    if (refusal.kind !== 'stated' || refusal.outcome.kind !== 'refused' || refusal.outcome.by !== 'origin') {
        throw new Error(
            `left-sender-own-refusal runs only where the matrix states an origin refusal, not on ${sender.input.carrier}.`
        );
    }
    return [
        toSendCommand({
            ...sender,
            index,
            payload: { marker: sender.scenarioKey, carrier: sender.input.carrier, index },
            delivery: {
                ack,
                reliability: 'at-least-once',
                ttlMs: NON_EXPIRING_TTL_MS,
                commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS
            }
        }),
        toObserveCommand({ ...sender, index, state: 'rejected' }),
        ...toAlmCarrierOutcomeFacts(refusal.outcome).map(([name, field, operator, expected]) =>
            toResultAssertion({
                step: sender,
                name: `assert-${name}-${index}`,
                resultName: `observe-rejected-${index}`,
                field,
                operator,
                expected
            })
        )
    ];
}
