import type { ALMessage } from '../al-contract.ts';

/** When the message was created. A producer that gives no creation time created it at the time in its id. */
export function toALMessageCreatedAtMs(msg: Pick<ALMessage, 'audit' | 'id'>): number {
    return msg.audit?.createdTs ?? msg.id.ts;
}
