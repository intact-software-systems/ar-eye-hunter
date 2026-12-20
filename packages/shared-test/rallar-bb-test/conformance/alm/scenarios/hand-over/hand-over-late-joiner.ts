import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_FALLBACK_CARRIERS } from '../../alm-conformance-carriers.ts';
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
import { toToldSkipWait } from '../../cell/alm-cell-told-skip-waits.ts';
import { toPauseCommand } from '../../to-pause-command.ts';
import {
    DIRECTOR_APPOINT_RESETTLE,
    toDirectorAppointCommand,
    toDirectorResignCommand,
    toLeaderActivityWait
} from '../leader-ack/leader-ack-commands.ts';
import {
    HAND_OVER_SEND_OPTIONS,
    HAND_OVER_SERVER_DELIVERY_MS,
    toCongestedAtAdmissionAssertions,
    toInOrderOnceRecipientCommands
} from './hand-over-commands.ts';
import {
    HAND_OVER_LEFT_OUT_ROLE,
    toCongestedAtAdmissionSends,
    toLeftOutRecipientCommands,
    toNoGapNackWait,
    toOrderingReportCommittedWait
} from './hand-over-left-out-commands.ts';

/** The WS-leg sends that open the track without `recipient-b`, then the RTC send that is its first. */
const WS_LEG_SENDS = [1, 2] as const;
const FIRST_FOR_JOINER = 3;

/**
 * L: a recipient that joins a track after its WS-leg sends enters at once and holds nothing. Sends 1 and 2 are
 * best-effort sends RTC refuses `congested` at admission while its leg is held at the watermark (D185), so each is a
 * fresh WS-leg admission that mints its sequence on WS, adds it to the room-wide floor and asks for its ordering
 * report; each asks for no receipt and skips `recipient-b`, which is fresh on the track when send 3 reaches the whole
 * room over RTC. The ordering reports name only `receiver`, so send 3 records `recipient-b` at none: it delivers 3 at
 * once, asks for nothing, and tells its app the conversation started at 3 (`started-here`). The sender's admission of
 * both reports is asserted, so the cell cannot pass on a record that never waited for one.
 *
 * Before the report, the two sends raised the room floor to 2 (`unreceiptedSeq`), so `recipient-b` read prior 2, opened
 * the track at 0 and asked for 1 and 2, which nobody could serve: it held 3 for D713's 7 to 10.5 s. `receiver` takes
 * the director's chair, so the lane names `recipient-b` as the session beside it.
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
            ? toJoinerCommands(recipient)
            : [
                toDirectorAppointCommand(recipient),
                ...toInOrderOnceRecipientCommands(recipient, FIRST_FOR_JOINER),
                toDirectorResignCommand(recipient)
            ]
};

/**
 * The joiner enters the track at send 3 with no record of it, so its app is told the conversation started there, after
 * 1 and 2, before 3 is delivered. Only the lane runs this cell, and it records track breaks: the hosted entries withhold
 * it, and a run that recorded none would fail the wait, not pass without it.
 */
function toJoinerCommands(joiner: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toToldSkipWait(joiner, { fromSeq: 1, throughSeq: FIRST_FOR_JOINER - 1, reason: 'started-here' }),
        ...toLeftOutRecipientCommands(joiner, [FIRST_FOR_JOINER])
    ];
}

function toLateJoinerSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const toSend = (seq: number) =>
        toOrderedSendCommands(
            sender,
            seq,
            seq === FIRST_FOR_JOINER ? HAND_OVER_SEND_OPTIONS : {
                ...HAND_OVER_SEND_OPTIONS,
                ack: 'none',
                reliability: 'best-effort',
                exceptPeers: [HAND_OVER_LEFT_OUT_ROLE]
            }
        );
    const step = (index: number) => ({ ...sender, index });
    return [
        toLeaderActivityWait(sender, true),
        ...toCongestedAtAdmissionSends(
            sender,
            WS_LEG_SENDS.join('-'),
            WS_LEG_SENDS.flatMap((seq) => [...toSend(seq), ...toSentCommands(step(seq))])
        ),
        ...WS_LEG_SENDS.flatMap((seq) => toCongestedAtAdmissionAssertions(step(seq), 'transport-accepted')),
        toPauseCommand(sender, 'server-delivery', HAND_OVER_SERVER_DELIVERY_MS),
        ...toSend(FIRST_FOR_JOINER),
        ...toReachedCommands(step(FIRST_FOR_JOINER)),
        toNoGapNackWait(sender),
        ...WS_LEG_SENDS.map((seq) => toOrderingReportCommittedWait(step(seq)))
    ];
}
