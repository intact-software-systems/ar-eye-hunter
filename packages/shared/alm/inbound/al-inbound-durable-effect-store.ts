import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { EntityStatus, NOT_COMPLETED_RETRYABLE_STATUSES } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { toError } from '../../resilience/to-error.ts';
import type { ALAdmissionBackend } from '../al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '../al-admission-work-backend.ts';
import {
    computeALInboundWaitedSeq,
    isALInboundDeliveryOwedBelow,
    isALInboundDeliveryReaching,
    type ALInboundDeliveryPosition,
    type ALInboundDeliveryPredecessor
} from './admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from './admission/resolve-al-ordering-observer-role.ts';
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

/** A delivery on its track, and which tracks the runtime reading it observes. */
export interface ALInboundOrderedDeliveryInput {
    readonly trackKey: string;
    readonly seq: number;
    readonly observer: ALOrderingObserver;
}

export interface ALInboundOrderedDeliveryRead {
    readonly completedThrough: number;
    readonly predecessor: ALInboundDeliveryPredecessor | undefined;
}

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
     * between that predecessor and `beforeSeq` were never this session's to deliver. Once that predecessor completed, or
     * once the WS server's track passed one with no stored slot (`readOrderingPredecessor`), it waits on a delivery still
     * owed between the progress and `beforeSeq` (`isALInboundDeliveryOwedBelow`). The completion's write reads the same
     * rule within its transaction (`readOrderedDeliveryWithin`).
     */
    async readOrderedDelivery(
        trackKey: string,
        beforeSeq: number,
        observer: ALOrderingObserver
    ): Promise<ALInboundOrderedDeliveryRead> {
        return await this.backend.readWithin(async (session) =>
            await this.readOrderedDeliveryWithin(session, { trackKey, seq: beforeSeq, observer })
        );
    }

    async readOrderedDeliveryWithin(
        session: ALAdmissionReadSession,
        delivery: ALInboundOrderedDeliveryInput
    ): Promise<ALInboundOrderedDeliveryRead> {
        const { trackKey, seq } = delivery;
        const progress = await session.read(`${this.namespace}:delivered:${trackKey}`, decodeALInboundDeliveryProgress);
        if (progress === undefined) {
            return { completedThrough: 0, predecessor: { kind: 'resync-required' } };
        }
        const completedThrough = progress.completedThrough;
        if (seq <= completedThrough + 1) {
            return { completedThrough, predecessor: undefined };
        }
        const next = await this.readSlotMessage(session, await this.readSlot(session, trackKey, completedThrough + 1));
        return {
            completedThrough,
            predecessor: next === undefined
                ? await this.readOwnPredecessor(session, { completedThrough, seq }, delivery)
                : await this.readDeliveryPredecessor(session, next)
        };
    }

    /** What the delivery at `position.seq` waits on when no slot follows the completed progress; `undefined` for nothing. */
    private async readOwnPredecessor(
        session: ALAdmissionReadSession,
        position: ALInboundDeliveryPosition,
        delivery: ALInboundOrderedDeliveryInput
    ): Promise<ALInboundDeliveryPredecessor | undefined> {
        const { trackKey } = delivery;
        const own = await this.readSlot(session, trackKey, position.seq);
        const predecessorSeq = own === undefined
            ? position.seq - 1
            : computeALInboundWaitedSeq(own.plan.orderingRuntime, position.seq);
        if (predecessorSeq > position.completedThrough) {
            const predecessor = await this.readReachingSlotMessage(session, trackKey, predecessorSeq);
            const waited = predecessor === undefined
                ? await this.readOrderingPredecessor(session, { ...delivery, seq: predecessorSeq })
                : await this.readDeliveryPredecessor(session, predecessor);
            if (waited !== undefined) {
                return waited;
            }
        }
        const owed = await this.readOwedSlotMessageBelow(session, trackKey, position);
        return owed === undefined ? undefined : await this.readDeliveryPredecessor(session, owed);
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

    /**
     * What a delivery waits on when the sequence it waits on, `waited.seq`, has no stored slot: that sequence while the
     * track has not reached it. Once the track passed it, no delivery will complete it: a newer message of its key
     * deleted it, or it expired. The WS server steps over it (`undefined`, D1106); a session is answered
     * `resync-required`, as is either observer once the track itself is gone.
     */
    private async readOrderingPredecessor(
        database: Pick<ALAdmissionBackend, 'read'>,
        waited: ALInboundOrderedDeliveryInput
    ): Promise<ALInboundDeliveryPredecessor | undefined> {
        const ordering = await database.read(
            `${this.namespace}:ordering:${waited.trackKey}`,
            decodeALInboundOrderingSnapshot
        );
        if (ordering === undefined) {
            return { kind: 'resync-required' };
        }
        if (ordering.lastContiguousSeq < waited.seq) {
            return { kind: 'effect' };
        }
        return waited.observer === 'every-track' ? undefined : { kind: 'resync-required' };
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
