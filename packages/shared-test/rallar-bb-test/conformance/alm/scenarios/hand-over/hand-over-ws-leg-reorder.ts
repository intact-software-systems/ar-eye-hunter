import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import {
    toHeldMessageFaultCommands,
    toHeldSendCommands,
    toRtcHeldSends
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
import { HOP_ORDERED } from '../../cell/to-alm-cell-skip-guard.ts';
import { RAISED_SENDER_ORDERED_TRACK_RATE } from '../../to-ordered-track-rate-commands.ts';
import { toPauseCommand } from '../../to-pause-command.ts';
import {
    HAND_OVER_SEND_OPTIONS,
    HAND_OVER_SERVER_DELIVERY_MS,
    toHandedOverToWsAssertions,
    toInOrderOnceRecipientCommands
} from './hand-over-commands.ts';

const TRACK_LENGTH = 3;

/**
 * The server orders a WS-leg send behind its WS-leg predecessor that reached it later: send 1 rides RTC; send 2 is held
 * on both legs, so it hands over to WS and its WS copy stays unsubmitted; the RTC leg of send 3 alone is held, so send 3
 * hands over and its WS copy reaches the server first; send 2 is released once the server took send 3. The receiver
 * reads 1, 2, 3 in order, each once, with no omission, stale copy or refused entry, and every handle reads
 * `acknowledged`.
 *
 * A real client produces this arrival order: WS readiness is decided per message, and a closed socket, a room-presence
 * ineligibility and backpressure each answer that message `not-ready` with a retry of its own, so a later WS-leg send
 * can reach the server before an earlier one the origin admitted first. The hold of send 2's WS copy stands in for any
 * of them.
 *
 * B5 itself, an RTC frame delayed in flight behind a WS copy of a later send, cannot be staged over the fallback
 * strategy: the data channel passes a `delay` decision through, and any hold of an RTC frame hands its message to WS
 * after three `not-ready` attempts (D56). The unit test
 * `packages/tests/shared/services/ws-queue-box-server-recipient-copy.test.ts` proves B5.
 */
export const handOverWsLegReorder: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-ws-leg-reorder',
    scenarioKey: 'hand-over-ws-leg-reorder',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    hopOrdering: HOP_ORDERED,
    orderedTrackRate: RAISED_SENDER_ORDERED_TRACK_RATE,
    toSenderCommands: toWsLegReorderSenderCommands,
    toRecipientCommands: (receiver) => toInOrderOnceRecipientCommands(receiver, TRACK_LENGTH)
};

function toWsLegReorderSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) => toOrderedSendCommands(sender, seq, HAND_OVER_SEND_OPTIONS);
    const held = { ...sender, index: 2 };
    const overtaking = { ...sender, index: 3 };
    const handedOver = toRtcHeldSends(sender, [overtaking.index], toSend);
    return [
        ...toSend(1),
        ...toReachedCommands({ ...sender, index: 1 }),
        ...toHeldSendCommands(held, toSend(held.index)),
        ...handedOver.held,
        ...toSentCommands(overtaking),
        toPauseCommand(sender, `server-delivery-${overtaking.index}`, HAND_OVER_SERVER_DELIVERY_MS),
        ...toHeldMessageFaultCommands(held, `release-message-${held.index}`, 0),
        ...[held, overtaking].flatMap(toReachedCommands),
        ...toHandedOverToWsAssertions(overtaking),
        ...handedOver.release
    ];
}
