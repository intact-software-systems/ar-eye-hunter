import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
import { toRtcHeldSends } from '../../alm-conformance-fault-commands.ts';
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
    DIRECTOR_APPOINT_RESETTLE,
    toDirectorAppointCommand,
    toDirectorResignCommand,
    toLeaderActivityWait
} from '../leader-ack/leader-ack-commands.ts';
import {
    HAND_OVER_LEFT_OUT_ROLE,
    HAND_OVER_SEND_OPTIONS,
    HAND_OVER_SERVER_DELIVERY_MS,
    toInOrderOnceRecipientCommands,
    toLeftOutRecipientCommands,
    toNoGapNackWait
} from './hand-over-commands.ts';

/** The WS-leg sends that open the track without `recipient-b`, then the RTC send that is its first. */
const WS_LEG_SENDS = [1, 2] as const;
const FIRST_FOR_JOINER = 3;

/**
 * L: a recipient that joins a track after its WS-leg sends enters at once and holds nothing. The RTC legs of sends 1
 * and 2 are held, so both hand over to WS; each asks for no receipt and skips `recipient-b`, which is fresh on the
 * track when send 3 reaches the whole room over RTC. The ordering reports name only `receiver`, so send 3 records
 * `recipient-b` at none: it delivers 3 at once and asks for nothing.
 *
 * Before the report, the two sends raised the room floor to 2, so `recipient-b` read prior 2, opened the track at 0
 * and asked for 1 and 2, which nobody could serve: it held 3 for D713's 7 to 10.5 s. `receiver` takes the director's
 * chair, so the lane names `recipient-b` as the session beside it.
 */
export const handOverLateJoiner: AlmConformanceScenarioDefinition = {
    scenarioId: 'hand-over-late-joiner',
    scenarioKey: 'hand-over-late-joiner',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS,
    roles: ['sender', 'receiver', HAND_OVER_LEFT_OUT_ROLE],
    laneFamily: 'three-agent',
    resettles: [DIRECTOR_APPOINT_RESETTLE],
    toSenderCommands: toLateJoinerSenderCommands,
    toRecipientCommands: (recipient) =>
        recipient.role === HAND_OVER_LEFT_OUT_ROLE
            ? toLeftOutRecipientCommands(recipient, [FIRST_FOR_JOINER])
            : [
                toDirectorAppointCommand(recipient),
                ...toInOrderOnceRecipientCommands(recipient, FIRST_FOR_JOINER),
                toDirectorResignCommand(recipient)
            ]
};

function toLateJoinerSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) =>
        toOrderedSendCommands(
            sender,
            seq,
            seq === FIRST_FOR_JOINER
                ? HAND_OVER_SEND_OPTIONS
                : { ...HAND_OVER_SEND_OPTIONS, ack: 'none', exceptPeers: [HAND_OVER_LEFT_OUT_ROLE] }
        );
    const handedOver = toRtcHeldSends(sender, WS_LEG_SENDS, toSend);
    return [
        toLeaderActivityWait(sender, true),
        ...handedOver.held,
        ...WS_LEG_SENDS.flatMap((seq) => toSentCommands({ ...sender, index: seq })),
        toPauseCommand(sender, 'server-delivery', HAND_OVER_SERVER_DELIVERY_MS),
        ...toSend(FIRST_FOR_JOINER),
        ...toReachedCommands({ ...sender, index: FIRST_FOR_JOINER }),
        toNoGapNackWait(sender),
        ...handedOver.release
    ];
}
