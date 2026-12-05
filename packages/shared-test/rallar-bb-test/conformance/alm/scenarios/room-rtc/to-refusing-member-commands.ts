import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceRole } from '../../alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '../../alm-conformance-scenario-definition.ts';
import {
    toInboundRefusalWait,
    toRefusedFrameCommands,
    toUndeliveredCommands,
    type RtcInboundRefusal
} from '../granted-rtc/rtc-publication-commands.ts';
import { toCueListenCommands, toCueWait } from '../topic-subscription/topic-subscription-publications.ts';

/** The members that each claim the sender's publication never reached them, which the sender's hold outlasts. */
export const REFUSING_MEMBERS: readonly AlmConformanceRole[] = ['receiver', 'recipient-b'];

/**
 * Both members drop the sender's rewritten room frame `unauthorized` for `refusal` and deliver nothing: the receiver
 * tells the sender so, and recipient-b waits for its own refusal before it hears the receiver's cue.
 */
export function toRefusingMemberCommands(
    member: AlmConformanceStepInput,
    refusal: RtcInboundRefusal
): readonly RallarBlackBoxTestCommand[] {
    return member.role === 'receiver'
        ? [...toCueListenCommands(member), ...toRefusedFrameCommands(member, refusal)]
        : [
            ...toCueListenCommands(member),
            toInboundRefusalWait(member, refusal),
            toCueWait(member, 'refused'),
            ...toUndeliveredCommands(member)
        ];
}
