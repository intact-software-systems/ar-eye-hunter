import type { ALAdmissionWriteContext } from '../../al-admission-backend.ts';
import { decodeALAdmissionRecord } from '../../al-admission-value-validation.ts';
import { markTerminalVolatileAdmissionRow } from '../../storage/in-memory-admission-work-write-buffer.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionObservations,
    ALInboundMessageOwner
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageOwnerKey, type ALInboundMessageRowsRead } from '../al-inbound-source-validation.ts';

/**
 * The volatile lane's marker of an unreceipted message's id and sender, which outlives the owner row its sweep reclaims
 * (ruled 2026-12-02, "Keep a small id marker"). It keeps the two facts a later copy reads from the owner row: whether the
 * first admission was origin-authenticated (D756) and whether it delivered the message here.
 */
export type ALInboundLiveIdMarker = Pick<ALInboundMessageOwner, 'originAuthenticated' | 'deliveredLocally'>;

/** The marker as an admission observed it: `held` is undefined when none lives. */
export type ALInboundLiveIdMarkerRead = Readonly<{ held: ALInboundLiveIdMarker | undefined; }>;

export function toALInboundLiveIdMarkerKey(namespace: string, msgId: string, senderId: string): string {
    return `${namespace}:live-id:${encodeURIComponent(msgId)}:${encodeURIComponent(senderId)}`;
}

/**
 * Marks the owner row the same transaction wrote terminal, for the sweep to reclaim, and writes the marker that outlives
 * it. Only an in-memory transaction can hold either: any other throws, so no database holds the marker.
 */
export async function markALInboundVolatileOwnerTerminal(
    transaction: ALAdmissionWriteContext,
    namespace: string,
    mutation: Extract<ALInboundAdmissionMutation, { kind: 'mark-terminal-volatile-msg-owner'; }>
): Promise<void> {
    const { msgId, senderId, liveIdMarker, liveIdMarkerExpireAtTimestamp } = mutation;
    markTerminalVolatileAdmissionRow(transaction, toALInboundMessageOwnerKey(namespace, msgId, senderId));
    await transaction.set(
        toALInboundLiveIdMarkerKey(namespace, msgId, senderId),
        liveIdMarker,
        liveIdMarkerExpireAtTimestamp
    );
}

export async function readALInboundLiveIdMarker(
    read: ALInboundMessageRowsRead
): Promise<ALInboundLiveIdMarker | undefined> {
    return await read.database.read(toALInboundLiveIdMarkerKey(read.namespace, read.msgId, read.senderId), (value) => {
        const { originAuthenticated, deliveredLocally } = decodeALAdmissionRecord(value, [
            'originAuthenticated',
            'deliveredLocally'
        ]);
        if (typeof originAuthenticated !== 'boolean' || typeof deliveredLocally !== 'boolean') {
            throw new TypeError('Stored live-id marker is invalid');
        }
        return { originAuthenticated, deliveredLocally };
    });
}

/** What a later copy knows of its id's first admission: its owner row, or, once the sweep reclaimed that, its marker. */
export function toALInboundFirstAdmission(
    observations: Pick<ALInboundAdmissionObservations, 'messageOwner' | 'liveIdMarker'>
): ALInboundLiveIdMarker | undefined {
    return observations.messageOwner ?? observations.liveIdMarker?.held;
}
