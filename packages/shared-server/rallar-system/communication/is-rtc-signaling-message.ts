import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';

/** An RTC signal names its topic as both its route and its payload type. */
export function isRtcSignalingMessage(message: ALMessage): boolean {
    return message.route.topicId === AppTopics.rtcSignaling && message.payload.typeId === AppTopics.rtcSignaling;
}
