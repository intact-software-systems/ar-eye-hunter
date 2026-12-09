import type { ALQosEffectivePolicy } from '../../../al-contracts/al-policy.ts';
import type { ALAdmissionWriteContext } from '../../al-admission-backend.ts';
import { decodeALAdmissionRecord } from '../../al-admission-value-validation.ts';
import { markTerminalVolatileAdmissionRow } from '../../storage/in-memory-admission-work-write-buffer.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionObservations,
    ALInboundMessageOwner,
    ALInboundMessageReadDto
} from '../al-inbound-admission-store.ts';
import { toALInboundMessageOwnerKey, type ALInboundMessageRowsRead } from '../al-inbound-source-validation.ts';

/**
 * The volatile lane's marker of an unreceipted message's id and sender, which outlives the owner row its sweep reclaims
 * (ruled 2026-12-02, "Keep a small id marker"). It keeps the one fact a later copy reads from the owner row: whether
 * this receiver handed its application the message, restated `false` with the owner row when a held message ends
 * without its release.
 */
export type ALInboundLiveIdMarker = Pick<ALInboundMessageOwner, 'deliveredLocally'>;

/** The marker as an admission observed it: `held` is undefined when none lives. */
export type ALInboundLiveIdMarkerRead = Readonly<{ held: ALInboundLiveIdMarker | undefined; }>;

export function toALInboundLiveIdMarkerKey(namespace: string, msgId: string, senderId: string): string {
    return `${namespace}:live-id:${encodeURIComponent(msgId)}:${encodeURIComponent(senderId)}`;
}

/**
 * Until when the marker of a message's id lives: the owner row's own lifetime, the deadline plus the receipt grace,
 * within the owner TTL. `null` for a message the lane keeps no marker of: any but an unreceipted one on the volatile
 * lane.
 */
export function computeALInboundLiveIdMarkerExpiryMs(
    read: Pick<ALInboundMessageReadDto, 'durability' | 'nowMs' | 'retention'>,
    effective: ALQosEffectivePolicy,
    ownerExpireAtTimestamp: number
): number | null {
    return read.durability === 'volatile' && effective.ack.algo === 'none'
        ? Math.min(ownerExpireAtTimestamp, read.nowMs + read.retention.msgOwnerTtlMs)
        : null;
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
        const { deliveredLocally } = decodeALAdmissionRecord(value, ['deliveredLocally']);
        if (typeof deliveredLocally !== 'boolean') {
            throw new TypeError('Stored live-id marker is invalid');
        }
        return { deliveredLocally };
    });
}

/** What a later copy knows of its id's first admission: its owner row, or, once the sweep reclaimed that, its marker. */
export function toALInboundFirstAdmission(
    observations: Pick<ALInboundAdmissionObservations, 'messageOwner' | 'liveIdMarker'>
): ALInboundLiveIdMarker | undefined {
    return observations.messageOwner ?? observations.liveIdMarker?.held;
}
