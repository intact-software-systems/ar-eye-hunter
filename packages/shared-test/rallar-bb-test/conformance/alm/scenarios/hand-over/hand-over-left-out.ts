import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toRtcHeldSends } from '../../alm-conformance-fault-commands.ts';
import {
    toOrderedSendCommands,
    toReachedCommands,
    toSentCommands,
    type AlmConformanceOrderedSendOptions
} from '../../alm-conformance-ordering-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toPauseCommand } from '../../to-pause-command.ts';
import {
    DIRECTOR_APPOINT_RESETTLE,
    toDirectorAppointCommand,
    toDirectorResignCommand,
    toLeaderActivityWait
} from '../leader-ack/leader-ack-commands.ts';
import {
    HAND_OVER_LEFT_OUT_ROLE,
    HAND_OVER_SEND_OPTIONS,
    HAND_OVER_SERVER_DELIVERY_MS,
    toHandedOverToWsAssertions,
    toInOrderOnceRecipientCommands,
    toLeftOutRecipientCommands,
    toNoGapNackWait
} from './hand-over-commands.ts';

const TRACK_LENGTH = 5;
/** The WS-leg send that asks for no receipt (W2) and the receipted one (W1's audience), each leaving `recipient-b` out. */
const UNRECEIPTED_LEFT_OUT = 2;
const RECEIPTED_LEFT_OUT = 4;

/**
 * W2 and W1's audience: a recipient left out of a WS-leg send reads an omission, not a stall. Sends 1, 3 and 5 go to the
 * whole room over RTC. Sends 2 and 4 skip `recipient-b` and go over WS: the RTC leg of each, 2 asking for no receipt and
 * 4 a receipted one, is held, so it hands over. RTC carries a receipted list send since #1005 signs every room send,
 * so 4 needs its own hold where it once was refused at RTC admission. The server's ordering report of each names only
 * `receiver`, so the RTC send after it records `recipient-b` where it was: `recipient-b` reads 3 and 5 as omissions past
 * 2 and 4, asks for nothing, and every receipted handle reads `acknowledged`.
 *
 * Before the report, send 2 raised the room floor that no receipt answers, so send 3's record told `recipient-b` it was
 * sent 2, and its gap NACK for 2 reached an RTC origin that cannot serve a WS sequence: the track stalled until resync.
 * The pause after each WS-leg send lets its copy reach `receiver` before the next RTC send, so `receiver`'s track asks
 * nothing either and the sender's absence of a gap NACK speaks for `recipient-b`. The lane names `recipient-b` as the
 * session beside the room's leader, so `receiver` takes the director's chair for the cell, as `paced-isolation-lists`
 * does.
 */
export const handOverLeftOut: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-left-out',
    scenarioKey: 'hand-over-left-out',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver', HAND_OVER_LEFT_OUT_ROLE],
    laneFamily: 'three-agent',
    resettles: [DIRECTOR_APPOINT_RESETTLE],
    toSenderCommands: toLeftOutSenderCommands,
    toRecipientCommands: (recipient) =>
        recipient.role === HAND_OVER_LEFT_OUT_ROLE
            ? toLeftOutRecipientCommands(recipient, [1, 3, 5])
            : [
                toDirectorAppointCommand(recipient),
                ...toInOrderOnceRecipientCommands(recipient, TRACK_LENGTH),
                toDirectorResignCommand(recipient)
            ]
};

function toLeftOutSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) => toOrderedSendCommands(sender, seq, toLeftOutSendOptions(seq));
    const unreceipted = toRtcHeldSends(sender, [UNRECEIPTED_LEFT_OUT], toSend);
    const receipted = toRtcHeldSends(sender, [RECEIPTED_LEFT_OUT], toSend);
    const step = (index: number) => ({ ...sender, index });
    return [
        toLeaderActivityWait(sender, true),
        ...toSend(1),
        ...toReachedCommands(step(1)),
        ...unreceipted.held,
        ...toSentCommands(step(UNRECEIPTED_LEFT_OUT)),
        toPauseCommand(sender, `server-delivery-${UNRECEIPTED_LEFT_OUT}`, HAND_OVER_SERVER_DELIVERY_MS),
        ...toSend(3),
        ...toReachedCommands(step(3)),
        ...receipted.held,
        ...toReachedCommands(step(RECEIPTED_LEFT_OUT)),
        ...toHandedOverToWsAssertions(step(RECEIPTED_LEFT_OUT)),
        toPauseCommand(sender, `server-delivery-${RECEIPTED_LEFT_OUT}`, HAND_OVER_SERVER_DELIVERY_MS),
        ...toSend(TRACK_LENGTH),
        ...toReachedCommands(step(TRACK_LENGTH)),
        toNoGapNackWait(sender),
        ...unreceipted.release,
        ...receipted.release
    ];
}

function toLeftOutSendOptions(seq: number): AlmConformanceOrderedSendOptions {
    switch (seq) {
        case UNRECEIPTED_LEFT_OUT:
            return { ...HAND_OVER_SEND_OPTIONS, ack: 'none', exceptPeers: [HAND_OVER_LEFT_OUT_ROLE] };
        case RECEIPTED_LEFT_OUT:
            return { ...HAND_OVER_SEND_OPTIONS, exceptPeers: [HAND_OVER_LEFT_OUT_ROLE] };
        default:
            return HAND_OVER_SEND_OPTIONS;
    }
}
