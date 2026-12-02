import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import {
    toHeldMessageFaultCommands,
    toHeldSendCommands,
    toRtcHeldMessageFaultCommands,
    toRtcHeldSendCommands
} from '../../alm-conformance-fault-commands.ts';
import {
    toOrderedSendCommands,
    toReachedCommands,
    toSentCommands
} from '../../alm-conformance-ordering-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toPauseCommand } from '../../to-pause-command.ts';
import {
    HAND_OVER_SEND_OPTIONS,
    toHandedOverToWsAssertions,
    toInOrderOnceRecipientCommands
} from './hand-over-commands.ts';

const TRACK_LENGTH = 3;
/** How long the server has to hand the WS copy of send 3 to the receiver before send 2 is released. */
const SERVER_DELIVERY_MS = 1_000;

/**
 * B5's interleave: send 2 is still in flight when the WS copy of send 3 reaches the receiver, and the receiver reads 1,
 * 2, 3 in order, each once, with no omission, stale copy or refused entry; every handle reads `acknowledged`.
 *
 * No fault delays an RTC frame: the data channel passes a `delay` decision through, and a held RTC frame hands its
 * message to WS after three `not-ready` attempts (D56). So send 2 is held on both legs, which hands it to WS and keeps
 * its WS copy unsubmitted, while the RTC leg of send 3 alone is held, so send 3 hands over and its copy flows. Send 1
 * rides RTC, so the server records no position of the receiver on the track; send 2 is released once the server took
 * send 3.
 */
export const handOverInFlightRecord: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-in-flight-record',
    scenarioKey: 'hand-over-in-flight-record',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    toSenderCommands: toInFlightRecordSenderCommands,
    toRecipientCommands: (receiver) => toInOrderOnceRecipientCommands(receiver, TRACK_LENGTH)
};

function toInFlightRecordSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) => toOrderedSendCommands(sender, seq, HAND_OVER_SEND_OPTIONS);
    const held = { ...sender, index: 2 };
    const overtaking = { ...sender, index: 3 };
    return [
        ...toSend(1),
        ...toReachedCommands({ ...sender, index: 1 }),
        ...toHeldSendCommands(held, toSend(held.index)),
        ...toRtcHeldSendCommands(sender, [overtaking.index], toSend),
        ...toSentCommands(overtaking),
        toPauseCommand(sender, `server-delivery-${overtaking.index}`, SERVER_DELIVERY_MS),
        ...toHeldMessageFaultCommands(held, `release-message-${held.index}`, 0),
        ...[held, overtaking].flatMap(toReachedCommands),
        ...toHandedOverToWsAssertions(overtaking),
        ...toRtcHeldMessageFaultCommands(overtaking, `release-message-${overtaking.index}`, 0)
    ];
}
