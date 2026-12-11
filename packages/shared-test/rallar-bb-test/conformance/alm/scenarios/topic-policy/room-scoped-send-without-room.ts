import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toSendCommand } from '../../alm-conformance-message-commands.ts';
import { toVerdictCommands } from '../../alm-conformance-receipt-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';

/**
 * The members topic the lanes' API profiles declare `scope: 'room'`. Outside `room.`, so a world send on it passes the
 * page's call and the WS service, and only the topic's declared scope refuses it.
 */
export const ALM_CONFORMANCE_ROOM_SCOPED_TOPIC_ID = 'app.alm-conformance-room-scoped';

/**
 * A7 topic scope. The sender sends once to the world, naming no room, on the `app.` topic the lane's API server
 * declares `scope: 'room'` (`RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`), through a members connect. A `room.` topic would not
 * do: the page refuses a world send on one at the call (`world-on-room-topic`). The page refuses this one `unauthorized`
 * before any carrier attempt, on every carrier, as the router would. The receiver only connects: the topic's fanout is
 * `none`, so no absence on it could fail.
 */
export const roomScopedSendWithoutRoom: AlmConformanceScenarioDefinition = {
    scenarioId: 'room-scoped-send-without-room',
    scenarioKey: 'room-scoped-send-without-room',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('room-scoped-send-without-room'),
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    toSenderCommands: toRoomlessSendCommands,
    toRecipientCommands: () => []
};

function toRoomlessSendCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    // A non-WS carrier's send names the cell's room; this one names none.
    const { roomRef: _roomRef, ...send } = toSendCommand({
        ...sender,
        index: 1,
        payload: { marker: sender.scenarioKey, carrier: sender.input.carrier },
        delivery: { scope: 'world', ack: 'none', reliability: 'best-effort' }
    });
    return [
        { ...send, topicId: ALM_CONFORMANCE_ROOM_SCOPED_TOPIC_ID },
        ...toVerdictCommands(
            sender,
            'rejected',
            toAlmCarrierOutcomeFacts(
                ALM_CARRIER_MATRIX['room-scoped-send-without-room'].cells[sender.input.carrier].outcome
            )
        )
    ];
}
