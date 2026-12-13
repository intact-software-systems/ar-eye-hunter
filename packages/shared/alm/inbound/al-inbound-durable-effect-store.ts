import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { EntityStatus, NOT_COMPLETED_RETRYABLE_STATUSES } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { toError } from '../../resilience/to-error.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '../al-admission-work-backend.ts';
import {
    computeALInboundWaitedSeq,
    isALInboundDeliveryOwedBelow,
    isALInboundDeliveryPassing,
    isALInboundDeliveryReaching,
    type ALInboundDeliveryPosition
} from './admission/al-inbound-delivery-progress.ts';
import type { ALInboundDeliveryProgress } from './al-inbound-admission-store.ts';
import { toALInboundReleaseEffectId } from './al-inbound-effect-intent.ts';
import {
    assertALInboundDeliveryOwner,
    decodeALInboundBufferedSnapshot,
    decodeALInboundDeliveryProgress,
    decodeALInboundOrderingSnapshot,
    readALInboundBufferedMessage,
    toALInboundBufferedSlot,
    toALInboundBufferedTrackPrefix,
    type ALInboundOrderedDeliverySnapshot,
    type ALInboundResolvedDeliverySnapshot,
    type ALStoredInboundBufferedSnapshot
} from './al-inbound-ordering-validation.ts';
import {
    decodeALInboundWorkEntry,
    toALInboundWorkKey,
    type ALInboundDurableEffectWrite
} from './al-inbound-work-entry.ts';

export interface ALInboundOrderedDeliveryRead {
    readonly completedThrough: number;
    readonly predecessor: ALInboundDeliveryPredecessor | undefined;
}

/**
 * What a delivery waits on: a delivery row still to run (`effect`), a predecessor whose slot is gone after the track's
 * position passed it while its release row is still to run (`passed`), or nothing it can wait on (`resync-required`).
 */
export type ALInboundDeliveryPredecessor =
    | { readonly kind: 'effect'; }
    | { readonly kind: 'passed'; }
    | { readonly kind: 'resync-required'; };

/**
 * What a release finds for a sequence whose slot is gone: `completed` once the progress reached it; `passing` when the
 * track's position passed it and no delivery is still owed below it, so the progress steps over it from `progress`;
 * `waiting` while a delivery below it is owed; `unreleased` when the track holds no progress or its position has not
 * passed the sequence, which no release can answer.
 */
export type ALInboundGoneSlotRead =
    | { readonly kind: 'completed'; readonly completedThrough: number; }
    | Readonly<{
        kind: 'passing';
        progress: ALInboundDeliveryProgress;
        /** A stored slot already waits past the sequence: the admission that rewrote the slot stated the skip. */
        stated: boolean;
    }>
    | { readonly kind: 'waiting' | 'unreleased'; };

/** The delivery row a track's slot names, and the carrier whose lane claims it. */
export interface ALInboundOrderedSuccessor {
    readonly effectId: string;
    readonly carrier: ALDeliveryCarrier;
}

export namespace ALInboundDurableEffectStore {
    export interface Dependencies {
        readonly backend: ALAdmissionWorkBackend;
        readonly namespace: string;
    }
}

/** Admission writes work atomically; the work port alone owns reservations and retry state. */
export class ALInboundDurableEffectStore {
    private readonly backend: ALAdmissionWorkBackend;
    private readonly namespace: string;

    constructor(dependencies: ALInboundDurableEffectStore.Dependencies) {
        this.backend = dependencies.backend;
        this.namespace = dependencies.namespace;
    }

    /**
     * A delivery waits on the slot after the completed progress when one exists. Without one, it waits on its own
     * slot's predecessor: `seq - 1`, or the prior its admission read past an omission or at an entry, so the sequences
     * between that predecessor and `beforeSeq` were never this session's to deliver. Once that predecessor completed, it
     * waits on a delivery still owed between the progress and `beforeSeq` (`isALInboundDeliveryOwedBelow`): a slot
     * rewritten past deleted ones is released above a stored copy that names the same prior, and follows it.
     */
    async readOrderedDelivery(trackKey: string, beforeSeq: number): Promise<ALInboundOrderedDeliveryRead> {
        return await this.backend.readWithin(async (session): Promise<ALInboundOrderedDeliveryRead> => {
            const progress = await session.read(
                `${this.namespace}:delivered:${trackKey}`,
                decodeALInboundDeliveryProgress
            );
            if (progress === undefined) {
                return { completedThrough: 0, predecessor: { kind: 'resync-required' } };
            }
            const completedThrough = progress.completedThrough;
            if (beforeSeq <= completedThrough + 1) {
                return { completedThrough, predecessor: undefined };
            }
            const next = await this.readSlotMessage(
                session,
                await this.readSlot(session, trackKey, completedThrough + 1)
            );
            return {
                completedThrough,
                predecessor: next === undefined
                    ? await this.readOwnPredecessor(session, trackKey, { completedThrough, seq: beforeSeq })
                    : await this.readDeliveryPredecessor(session, next)
            };
        });
    }

    /** Where a release whose slot is gone stands: read with the progress, the position and the slots below it. */
    async readGoneSlot(trackKey: string, seq: number): Promise<ALInboundGoneSlotRead> {
        return await this.backend.readWithin(async (session): Promise<ALInboundGoneSlotRead> => {
            const progress = await session.read(
                `${this.namespace}:delivered:${trackKey}`,
                decodeALInboundDeliveryProgress
            );
            if (progress !== undefined && seq <= progress.completedThrough) {
                return { kind: 'completed', completedThrough: progress.completedThrough };
            }
            const ordering = await session.read(
                `${this.namespace}:ordering:${trackKey}`,
                decodeALInboundOrderingSnapshot
            );
            if (progress === undefined || ordering === undefined || ordering.lastContiguousSeq < seq) {
                return { kind: 'unreleased' };
            }
            const owed = await this.readOwedSlotMessageBelow(session, trackKey, {
                completedThrough: progress.completedThrough,
                seq
            });
            if (owed !== undefined) {
                return { kind: 'waiting' };
            }
            const slots = await this.readSlots(session, trackKey);
            return { kind: 'passing', progress, stated: slots.some((slot) => isALInboundDeliveryPassing(slot, seq)) };
        });
    }

    /** What the delivery at `position.seq` waits on when no slot follows the completed progress; `undefined` for nothing. */
    private async readOwnPredecessor(
        session: ALAdmissionReadSession,
        trackKey: string,
        position: ALInboundDeliveryPosition
    ): Promise<ALInboundDeliveryPredecessor | undefined> {
        const own = await this.readSlot(session, trackKey, position.seq);
        const predecessorSeq = own === undefined
            ? position.seq - 1
            : computeALInboundWaitedSeq(own.plan.orderingRuntime, position.seq);
        if (predecessorSeq <= position.completedThrough) {
            const owed = await this.readOwedSlotMessageBelow(session, trackKey, position);
            return owed === undefined ? undefined : await this.readDeliveryPredecessor(session, owed);
        }
        const predecessor = await this.readReachingSlotMessage(session, trackKey, predecessorSeq);
        return predecessor === undefined
            ? await this.readOrderingPredecessor(session, trackKey, predecessorSeq)
            : await this.readDeliveryPredecessor(session, predecessor);
    }

    /** The delivery row the track's slot after `completedThrough` names, and that slot's carrier. */
    async readOrderedSuccessor(
        trackKey: string,
        completedThrough: number
    ): Promise<ALInboundOrderedSuccessor | undefined> {
        return await this.backend.readWithin(async (session) => {
            const next = await this.readSlot(session, trackKey, completedThrough + 1);
            return next?.delivery === undefined
                ? undefined
                : { effectId: next.delivery.effectId, carrier: next.carrier };
        });
    }

    private async readSlot(
        session: ALAdmissionReadSession,
        trackKey: string,
        seq: number
    ): Promise<ALStoredInboundBufferedSnapshot | undefined> {
        const slot = toALInboundBufferedSlot(this.namespace, trackKey, seq);
        return await session.read(slot.key, (value) => decodeALInboundBufferedSnapshot(value, slot));
    }

    /**
     * The message of the slot whose completed delivery reaches `seq`: its own slot, read by its key, or when that is
     * absent, or left with its message during the read, one whose reach a bounded hold extended past it, found among
     * the track's slots.
     */
    private async readReachingSlotMessage(
        session: ALAdmissionReadSession,
        trackKey: string,
        seq: number
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        const own = await this.readSlotMessage(session, await this.readSlot(session, trackKey, seq));
        if (own !== undefined) {
            return own;
        }
        return await this.readSlotMessage(
            session,
            (await this.readSlots(session, trackKey)).find((slot) => isALInboundDeliveryReaching(slot, seq))
        );
    }

    /**
     * The message of a slot whose delivery the one at `position.seq` follows (`isALInboundDeliveryOwedBelow`), past any
     * that expired with its message during the read.
     */
    private async readOwedSlotMessageBelow(
        session: ALAdmissionReadSession,
        trackKey: string,
        position: ALInboundDeliveryPosition
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        const slots = await this.readSlots(session, trackKey);
        for (const slot of slots.filter((stored) => isALInboundDeliveryOwedBelow(stored, position))) {
            const message = await this.readSlotMessage(session, slot);
            if (message !== undefined) {
                return message;
            }
        }
        return undefined;
    }

    private async readSlots(
        session: ALAdmissionReadSession,
        trackKey: string
    ): Promise<readonly ALStoredInboundBufferedSnapshot[]> {
        const prefix = toALInboundBufferedTrackPrefix(this.namespace, trackKey);
        const slots = await session.list(
            prefix,
            (value, key) => decodeALInboundBufferedSnapshot(value, { trackKey, prefix, key })
        );
        return slots.map((slot) => slot.value);
    }

    /** The slot's message, or `undefined` for no slot: none was read, or it expired with its message meanwhile. */
    private async readSlotMessage(
        session: ALAdmissionReadSession,
        stored: ALStoredInboundBufferedSnapshot | undefined
    ): Promise<ALInboundResolvedDeliverySnapshot | undefined> {
        return stored === undefined
            ? undefined
            : await readALInboundBufferedMessage({
                database: session,
                backend: this.backend,
                namespace: this.namespace,
                stored
            });
    }

    private async readOrderingPredecessor(
        session: ALAdmissionReadSession,
        trackKey: string,
        expectedSeq: number
    ): Promise<ALInboundDeliveryPredecessor> {
        const ordering = await session.read(
            `${this.namespace}:ordering:${trackKey}`,
            decodeALInboundOrderingSnapshot
        );
        if (ordering === undefined) {
            return { kind: 'resync-required' };
        }
        if (ordering.lastContiguousSeq < expectedSeq) {
            return { kind: 'effect' };
        }
        const release = await session.readWork(
            toALInboundWorkKey(this.namespace, toALInboundReleaseEffectId(trackKey, expectedSeq))
        );
        return {
            kind: release !== undefined && NOT_COMPLETED_RETRYABLE_STATUSES.has(release.status)
                ? 'passed'
                : 'resync-required'
        };
    }

    private async readDeliveryPredecessor(
        session: ALAdmissionReadSession,
        snapshot: ALInboundOrderedDeliverySnapshot
    ): Promise<ALInboundDeliveryPredecessor> {
        if (snapshot.delivery === undefined) {
            return { kind: 'effect' };
        }
        const entry = await session.readWork(toALInboundWorkKey(this.namespace, snapshot.delivery.effectId));
        if (entry === undefined) {
            return { kind: 'resync-required' };
        }
        if (!NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status) && entry.status !== EntityStatus.COMPLETED) {
            return { kind: 'resync-required' };
        }
        const effect = decodeALInboundWorkEntry(entry, this.namespace);
        try {
            assertALInboundDeliveryOwner(effect.payload, snapshot);
        }
        catch (error) {
            throw new ALAdmissionCorruptionError(JSON.stringify(entry.key), toError(error));
        }
        return { kind: NOT_COMPLETED_RETRYABLE_STATUSES.has(entry.status) ? 'effect' : 'resync-required' };
    }

    async persistEffect(tx: ALAdmissionWorkWriteContext, effect: ALInboundDurableEffectWrite): Promise<void> {
        const existing = await tx.readWork(effect.entry.key);
        if (existing !== undefined) {
            const stored = decodeALInboundWorkEntry(existing, this.namespace);
            if (!jsonEquals(stored.payload, effect.payload)) {
                throw new ALAdmissionCorruptionError(
                    JSON.stringify(effect.entry.key),
                    new TypeError('Stored inbound work differs from its computed identity')
                );
            }
            return;
        }
        tx.writeWork(effect.entry);
    }
}
