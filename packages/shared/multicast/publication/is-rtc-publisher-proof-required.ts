import { isALRoomSend } from '../../al-contracts/al-audience-narrowing.ts';
import type { ALMessage } from '../../al-contracts/al-contract.ts';

export interface IsRtcPublisherProofRequiredInput {
    readonly message: ALMessage;
    /** Whether the page grants the frame's topic; who may publish on it is a separate question, not asked here. */
    readonly topicGranted: boolean;
}

/**
 * Whether RTC carries a frame only with its origin's publisher proof: a publication on a granted topic, or a room send
 * (`isALRoomSend`) whatever receipt it asks (S1, S2). Its origin signs such a frame once it has frozen its audience,
 * every hop verifies it before it plans it, and a relay forwards it with its proof. Any other frame, a room unicast
 * included, needs none: it travels only over its origin's own channel, whose peer its receiver checks.
 */
export function isRtcPublisherProofRequired(input: IsRtcPublisherProofRequiredInput): boolean {
    return input.topicGranted || isALRoomSend(input.message);
}
