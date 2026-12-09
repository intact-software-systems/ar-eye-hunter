import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { toAddresseeReceiptAssertions, toResultAssertion } from '../alm-conformance-message-commands.ts';
import { toAddressedSendCommands } from '../alm-conformance-receipt-commands.ts';
import { toReceivedCommand } from '../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../carrier-matrix/to-alm-carrier-outcome-facts.ts';

/** What a send addressed to the server comes to on each carrier the cell runs over. */
const SERVER_PEER_UNICAST_CELLS = ALM_CARRIER_MATRIX['server-peer-unicast'].cells;

/**
 * D57 as applied: a `command` addressed to the WS server ends `acknowledged` on the server's own ACK, and the server
 * keeps it, so the room's other member receives nothing for the whole window. Under `rtc-with-ws-fallback` the browser
 * routes the send to WS at once (T5): its one attempt is the WS one, with no hand-over from an RTC leg.
 */
export const serverCommand: AlmConformanceScenarioDefinition = {
    scenarioId: 'server-command',
    scenarioKey: 'server-command',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('server-command'),
    roles: ['sender', 'receiver'],
    laneFamily: 'addressed',
    toSenderCommands: toServerCommandSenderCommands,
    toRecipientCommands: (
        receiver
    ) => [toReceivedCommand({ ...receiver, index: 1, count: 1, absent: true })]
};

function toServerCommandSenderCommands(
    sender: AlmConformanceStepInput
): readonly RallarBlackBoxTestCommand[] {
    return [
        ...toAddressedSendCommands(sender, 'server'),
        ...toAddresseeReceiptAssertions(sender, 'observe-acknowledged-1'),
        ...toWsRouteAssertions(sender)
    ];
}

/** Over `ws` the send has no other carrier, so only a cell the matrix states routed to WS reads its one attempt. */
function toWsRouteAssertions(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const { outcome } = SERVER_PEER_UNICAST_CELLS[sender.input.carrier];
    if (outcome.kind !== 'handed-to-ws' || outcome.at !== 'routing') {
        return [];
    }
    return toAlmCarrierOutcomeFacts(outcome).map(([name, field, operator, expected]) =>
        toResultAssertion({
            step: sender,
            name: `assert-${name}-1`,
            resultName: 'observe-acknowledged-1',
            field,
            operator,
            expected
        })
    );
}
