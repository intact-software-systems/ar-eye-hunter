import { RALLAR_CRDT_ROOM_TOPIC_ID, RALLAR_CRDT_UPDATE_TYPE_ID } from '@shared/crdt/crdt-types.ts';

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
 * Over the 16 KiB the lane's API server declares for the CRDT update type on `room.crdt`, the one declared limit under
 * the page's own 64 KiB (the CRDT sync types declare 64 KiB), which would refuse the send at its call instead.
 */
const OVER_DECLARED_LIMIT_FILLER = 'x'.repeat(17_000);

/**
 * A7 payload limit. The sender sends once on the CRDT update topic and type, the declaration the lane's server states a
 * `maxPayloadBytes` for, through a members connect, with a payload over that limit. The page refuses it `oversized`
 * before any carrier attempt, so no CRDT handler of the server sees it. The receiver only connects: the update topic's
 * fanout is `none` and no receiver page opens its type, so no absence on it could fail.
 */
export const payloadOverDeclaredTopicLimit: AlmConformanceScenarioDefinition = {
    scenarioId: 'payload-over-declared-topic-limit',
    scenarioKey: 'payload-over-declared-topic-limit',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('payload-over-declared-topic-limit'),
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    toSenderCommands: toOversizedSendCommands,
    toRecipientCommands: () => []
};

function toOversizedSendCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const send = toSendCommand({
        ...sender,
        index: 1,
        payload: { marker: sender.scenarioKey, carrier: sender.input.carrier, filler: OVER_DECLARED_LIMIT_FILLER },
        delivery: { ack: 'none', reliability: 'best-effort' }
    });
    return [
        { ...send, topicId: RALLAR_CRDT_ROOM_TOPIC_ID, typeId: RALLAR_CRDT_UPDATE_TYPE_ID },
        ...toVerdictCommands(
            sender,
            'rejected',
            toAlmCarrierOutcomeFacts(
                ALM_CARRIER_MATRIX['payload-over-declared-topic-limit'].cells[sender.input.carrier].outcome
            )
        )
    ];
}
