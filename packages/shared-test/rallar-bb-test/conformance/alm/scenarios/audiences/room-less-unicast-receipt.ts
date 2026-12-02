import { AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { NON_EXPIRING_SEND_TIMEOUT_MS, NON_EXPIRING_TTL_MS } from '../../alm-conformance-budgets.ts';
import { toControlAdmissionWait } from '../../alm-conformance-diagnostic-waits.ts';
import {
    toAddresseeReceiptAssertions,
    toAdmissionCommands,
    toObserveCommand,
    toReceiptsCommand,
    toSendCommand
} from '../../alm-conformance-message-commands.ts';
import type { AlmConformanceReceiptRoles } from '../../alm-conformance-receipt-commands.ts';
import { toSingleArrivalReceiverCommands } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';

const RECEIVER_CONFIRMED: AlmConformanceReceiptRoles = {
    confirmed: ['receiver'],
    unconfirmed: [],
    outsideAudience: []
};

/**
 * R21: a `command` addressed to the receiver's session in world scope names no room, and its `receiver` receipt is a
 * receipt of one. The origin commits the server's `admitted` receipt, then its `complete` one; the handle ends
 * `acknowledged`, expecting and confirming one recipient, which the identity assessment joins to the receiver's
 * session after the run. The receiver delivers it once. Over `ws` alone: an RTC peer send names its room, so both RTC
 * strategies refuse one in world scope at the call (`$.scope`, `unsupported`), and no RTC leg hands it to WS.
 */
export const roomLessUnicastReceipt: AlmConformanceScenarioDefinition = {
    scenarioId: 'room-less-unicast-receipt',
    scenarioKey: 'room-less-unicast-receipt',
    tags: FULL_TAGS,
    carriers: ['ws'],
    roles: ['sender', 'receiver'],
    laneFamily: 'addressed',
    topic: 'world',
    toReceiptRoles: () => RECEIVER_CONFIRMED,
    toSenderCommands: toRoomLessUnicastReceiptSenderCommands,
    toRecipientCommands: toSingleArrivalReceiverCommands
};

function toRoomLessUnicastReceiptSenderCommands(
    sender: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    const step = { ...sender, index: 1 };
    return [
        toSendCommand({
            ...step,
            payload: { marker: sender.scenarioKey, carrier: sender.input.carrier },
            delivery: {
                scope: 'world',
                toPeer: 'receiver',
                ack: 'receiver',
                ttlMs: NON_EXPIRING_TTL_MS,
                commandTimeoutMs: NON_EXPIRING_SEND_TIMEOUT_MS
            }
        }),
        ...toAdmissionCommands(step),
        ...(['admitted', 'complete'] as const).map((receiptPhase) =>
            toControlAdmissionWait({
                step,
                name: `receipt-${receiptPhase}-1`,
                controlTypeId: AL_CONTROL_RECEIPT_TYPE_ID,
                outcome: 'committed',
                receiptPhase
            })
        ),
        toObserveCommand({ ...step, state: 'acknowledged' }),
        ...toAddresseeReceiptAssertions(sender, 'observe-acknowledged-1'),
        toReceiptsCommand(step)
    ];
}
