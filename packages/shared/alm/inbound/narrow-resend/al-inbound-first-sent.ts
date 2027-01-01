import { decodeALAdmissionNumber } from '../../al-admission-value-validation.ts';
import { readALInboundMessageOwner, type ALInboundMessageRowsRead } from '../al-inbound-source-validation.ts';
import type { ALInboundLiveIdMarker } from '../lane/al-inbound-live-id-marker.ts';

/** What an arriving copy finds of its message when nothing came under the copy's own id, but something of its key did. */
export interface ALInboundFirstSentRead {
    /** The id the message was first sent under, which a narrow resend names beside its own. */
    readonly msgId: string;
    /** Whether the application got it. Undefined with no record of this sender's message: the copy is then a duplicate. */
    readonly deliveredLocally: boolean | undefined;
}

export interface ReadALInboundFirstSentInput {
    readonly firstSentMsgId: string;
    readonly dedupExpiresAt: number | undefined;
    /** What is known of the copy's own id. */
    readonly firstAdmission: ALInboundLiveIdMarker | undefined;
}

/** The row a narrow resend that delivers here writes beside its dedup row, for the copies that come under other ids. */
export function toALInboundResentKey(namespace: string, msgId: string, senderId: string): string {
    return `${namespace}:resent:${encodeURIComponent(msgId)}:${encodeURIComponent(senderId)}`;
}

/**
 * A receipt needs a record that this peer took the message in (D1390), and the dedup row is none: it can name a bare id,
 * which another sender's message may share. The record is the row of a resend that delivered here or, for a resend, the
 * owner row of the first id.
 */
export async function readALInboundFirstSent(
    copy: ALInboundMessageRowsRead,
    { firstSentMsgId: msgId, dedupExpiresAt, firstAdmission }: ReadALInboundFirstSentInput
): Promise<ALInboundFirstSentRead> {
    if (dedupExpiresAt === undefined || firstAdmission !== undefined) {
        return { msgId, deliveredLocally: undefined };
    }
    const resentKey = toALInboundResentKey(copy.namespace, msgId, copy.senderId);
    if (await copy.database.read(resentKey, decodeALAdmissionNumber) !== undefined) {
        return { msgId, deliveredLocally: true };
    }
    const owner = msgId === copy.msgId ? undefined : await readALInboundMessageOwner({ ...copy, msgId });
    return { msgId, deliveredLocally: owner?.deliveredLocally };
}
