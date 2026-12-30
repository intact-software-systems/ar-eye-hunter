import type { ALMessageId } from '@shared/al-contracts/al-contract.ts';
import { toALMessageIdOfSender } from '@shared/al-contracts/message-id/al-message-id.ts';

/** The identity `senderId` gives the same message as its own: a message id names its sender (D1475). */
export function toTestALIdOfSender(id: ALMessageId, senderId: string): ALMessageId {
    return { ...id, msgId: toALMessageIdOfSender(id.msgId, senderId), senderId };
}
