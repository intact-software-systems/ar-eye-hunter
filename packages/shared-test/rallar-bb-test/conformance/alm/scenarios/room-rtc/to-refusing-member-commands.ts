import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceStepInput } from '../../alm-conformance-scenario-definition.ts';
import {
    toInboundRefusalWait,
    toRefusedFrameCommands,
    toUndeliveredWait,
    type GrantedRtcInboundRefusal
} from '../granted-rtc/granted-rtc-commands.ts';
import { toCueListenCommands, toCueWait } from '../topic-subscription/topic-subscription-publications.ts';

/**
 * Both members drop the sender's rewritten room frame `unauthorized` for `refusal` and deliver nothing: the receiver
 * tells the sender so, and recipient-b waits for its own refusal before it hears the receiver's cue.
 */
export function toRefusingMemberCommands(
    member: AlmConformanceStepInput,
    refusal: GrantedRtcInboundRefusal
): readonly RallarBlackBoxTestCommand[] {
    return member.role === 'receiver'
        ? [...toCueListenCommands(member), ...toRefusedFrameCommands(member, refusal)]
        : [
            ...toCueListenCommands(member),
            toInboundRefusalWait(member, refusal),
            toCueWait(member, 'refused'),
            toUndeliveredWait(member)
        ];
}
