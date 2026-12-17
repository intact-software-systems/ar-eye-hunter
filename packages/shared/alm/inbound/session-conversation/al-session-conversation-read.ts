import { isALOrderingSnapshotLive } from '../../../al-contracts/al-runtime.ts';
import type { ALAdmissionWorkBackend } from '../../al-admission-work-backend.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundCommitBundle,
    ALInboundDeliveryProgress,
    ALInboundOrderingTrackRead
} from '../al-inbound-admission-store.ts';
import {
    decodeALInboundOrderingSnapshot,
    type ALInboundResolvedDeliverySnapshot
} from '../al-inbound-ordering-validation.ts';
import type { ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';
import { isALSessionConversation, type ALSessionConversation } from './al-session-conversation.ts';

/** A session's conversation as a look reads it: its record, its held copies and its delivery progress, read together. */
export interface ALSessionConversationRead {
    readonly trackKey: string;
    readonly nowMs: number;
    /** The live record; `undefined` for none, or for a position row the version before wrote. */
    readonly conversation: ALSessionConversation | undefined;
    /** The track's live slots, held and released, lowest first. */
    readonly buffered: readonly ALInboundResolvedDeliverySnapshot[];
    readonly deliveryProgress: ALInboundDeliveryProgress | undefined;
}

/** What one look at a conversation writes: its record, the slots and progress it changes, and its release and ask rows. */
export interface ALSessionConversationStep {
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly durableEffects: readonly ALInboundDurableEffectWrite[];
}

/** A conversation the store holds, by its track. */
export interface ALSessionConversationListing {
    readonly trackKey: string;
    readonly conversation: ALSessionConversation;
}

/** What a session's look lists and commits through the inbound store. */
export interface ALSessionConversationStore {
    /** Every live conversation record a session holds, in one list of the ordering rows. */
    listConversations(nowMs: number): Promise<readonly ALSessionConversationListing[]>;

    /**
     * A look's step, guarded by the track read it was computed from as an admission's bundle is by its read; the rules
     * an admission's bundle answers for what it writes are not a look's.
     */
    commitConversationStep(step: ALInboundCommitBundle): Promise<'committed' | 'conflict' | 'expired'>;
}

/** The conversation a track read by its key holds. */
export function toALSessionConversationRead(
    trackKey: string,
    track: ALInboundOrderingTrackRead
): ALSessionConversationRead {
    const { observations, nowMs, orderingTrackTtlMs } = track;
    const snapshot = observations.ordering?.snapshot;
    const live = isALOrderingSnapshotLive(snapshot, orderingTrackTtlMs, nowMs);
    return {
        trackKey,
        nowMs,
        conversation: live && isALSessionConversation(snapshot) ? snapshot : undefined,
        buffered: observations.ordering?.buffered ?? [],
        deliveryProgress: observations.deliveryProgress?.value
    };
}

/** The live conversation records among a store's ordering rows, each by the track its key names after `prefix`. */
export async function readALSessionConversationListings(
    backend: Pick<ALAdmissionWorkBackend, 'readWithin'>,
    input: Readonly<{ prefix: string; orderingTrackTtlMs: number; nowMs: number; }>
): Promise<readonly ALSessionConversationListing[]> {
    const { prefix, orderingTrackTtlMs, nowMs } = input;
    const rows = await backend.readWithin((session) => session.list(prefix, decodeALInboundOrderingSnapshot));
    return rows.flatMap((row) =>
        isALSessionConversation(row.value) && isALOrderingSnapshotLive(row.value, orderingTrackTtlMs, nowMs)
            ? [{ trackKey: row.key.slice(prefix.length), conversation: row.value }]
            : []
    );
}
