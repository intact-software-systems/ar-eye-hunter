import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../al-contracts/al-contract.ts';
import { toALGapRequestNumberField, type ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    newALRepairControlMessage
} from '../../al-contracts/al-control.ts';
import type { ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import type { ALOrderingObservation, ALSeqRange } from '../../al-contracts/al-runtime.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { computeALInboundWitnessedCompletedThrough } from './admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from './admission/resolve-al-ordering-observer-role.ts';
import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionObservations,
    ALInboundBufferedReleaseReadDto,
    ALInboundCommitBundle,
    ALInboundDurableEffect,
    ALInboundMessageReadDto
} from './al-inbound-admission-store.ts';
import type { ALInboundEffectIntent } from './al-inbound-effect-intent.ts';
import type { ALInboundOrderedDeliverySnapshot } from './al-inbound-ordering-validation.ts';
import { computeALInboundWorkEntry, type ALInboundDurableEffectWrite } from './al-inbound-work-entry.ts';
import { toALForwardedReceiptControlMessage } from './control/to-al-forwarded-receipt-control-message.ts';
import { isALInboundMessageRetainingWork } from './gap-renewal/compute-al-inbound-gap-renewal.ts';
import { computeALInboundLiveIdMarkerExpiryMs } from './lane/al-inbound-live-id-marker.ts';
import {
    isALInboundRecipientReceiptIntent,
    resolveALInboundReceiptStanding
} from './receipt-proof/is-al-inbound-recipient-receipt.ts';
import { toALSessionDeliverableRestated } from './session-conversation/to-al-session-deliverable-restated.ts';
import {
    ownsALInboundDeliverySlot,
    toALSessionDeliveryEffects
} from './session-conversation/to-al-session-delivery-effects.ts';

export interface ALInboundEffectPreparationDependencies {
    readonly newControlId: () => string;
    readonly selfPeerId: string;
    readonly createInboxEntry: (msg: ALMessage) => ResourceEntry;
}

export interface ALInboundEffectFacts {
    readonly selfPeerId: string;
    readonly observedAtEpochMs: number;
    readonly controlIdPrefix: string;
    /**
     * Reads the relays a gap NACK about the message may pass from its room's live sessions; called only when a gap NACK
     * is built, so an admission or release that builds none reads no room.
     */
    readonly readGapNackRelayHops: () => number;
}

export interface PrepareALInboundCommitBundleInput {
    readonly read: ALInboundMessageReadDto | ALInboundBufferedReleaseReadDto;
    /**
     * A session (`addressed`) keeps its ordered delivery rows one claim past their copy's end
     * (`toALSessionDeliveryEffects`).
     */
    readonly orderingObserver: ALOrderingObserver;
    readonly mutations: readonly ALInboundAdmissionMutation[];
    readonly effects: readonly ALInboundEffectIntent[];
    readonly facts: ALInboundEffectFacts;
}

interface ALInboundControlOrdering {
    readonly orderingKey?: string;
    readonly expectedSeq?: number;
    readonly missingRanges?: readonly ALSeqRange[];
}

export interface PrepareALInboundDurableEffectInput {
    readonly payload: ALInboundEffectIntent['payload'];
    readonly facts: ALInboundEffectFacts;
    readonly traceId: string;
    /** The prepared message's sender, whom a NACK about it names as its origin. */
    readonly originPeerId: string;
    readonly index: number;
    readonly carrier: ALDeliveryCarrier;
}

/**
 * Captures shell-owned identity before the admission computation, and the reader of the room's relay hop grant, which
 * that computation calls, reading the room's live session count, only when it builds a gap NACK.
 */
export function readALInboundEffectFacts(
    nowMs: number,
    dependencies: ALInboundEffectPreparationDependencies,
    readGapNackRelayHops: () => number
): ALInboundEffectFacts {
    return {
        selfPeerId: dependencies.selfPeerId,
        observedAtEpochMs: nowMs,
        controlIdPrefix: dependencies.newControlId(),
        readGapNackRelayHops
    };
}

export function prepareALInboundCommitBundle(
    input: PrepareALInboundCommitBundleInput
): ALInboundCommitBundle {
    const { read } = input;
    const msg = toPreparedALInboundMessage(read);
    const durableEffects = toALSessionDeliveryEffects({
        orderingObserver: input.orderingObserver,
        namespace: read.namespace,
        readSnapshots: read.kind === 'incoming' ? read.bufferedSnapshots : [read.snapshot],
        mutations: input.mutations
    }, computeDurableEffects(input));
    const deliveryMutations = computeDeliveryOwnerMutations(input, durableEffects);
    const mutations = toALSessionDeliverableRestated([
        ...deliveryMutations,
        ...computeDeliveryProgressRetention(input, deliveryMutations)
    ]);
    const ownedWorkExpiries = [
        ...durableEffects.flatMap((effect) =>
            isALInboundMessageRetainingWork(effect.payload) ? [effect.expireAtTimestamp] : []
        ),
        ...mutations.flatMap((mutation) => isOwnedWorkMutation(mutation) ? [mutation.expireAtTimestamp] : [])
    ];
    return {
        admissionExpiresAtMs: read.kind === 'incoming'
            ? resolveALMessageExpireAtMs(msg) ?? read.nowMs + read.retention.durableEffectTtlMs
            : null,
        senderId: msg.id.senderId,
        observations: read.observations,
        mutations: [
            ...toCanonicalMessageMutations(mutations, msg, ownedWorkExpiries),
            ...toProvenanceMutations(input, mutations, ownedWorkExpiries)
        ],
        durableEffects
    };
}

function toPreparedALInboundMessage(read: PrepareALInboundCommitBundleInput['read']): ALMessage {
    return read.kind === 'incoming' ? read.msg : read.snapshot.msg;
}

function computeDurableEffects(input: PrepareALInboundCommitBundleInput): readonly ALInboundDurableEffectWrite[] {
    const { read, facts } = input;
    const msg = toPreparedALInboundMessage(read);
    const { traceId, senderId: originPeerId } = msg.id;
    const standing = resolveALInboundReceiptStanding(msg, toPreparedALInboundPlan(read), facts.selfPeerId);
    return input.effects.map((effect, index) => {
        const expireAtTimestamp = effect.expireAtTimestamp ?? read.nowMs + read.retention.durableEffectTtlMs;
        const payload = prepareALInboundDurableEffect({
            payload: effect.payload,
            facts,
            traceId,
            originPeerId,
            index,
            carrier: effect.carrier
        });
        // A repeated data admission may emit a new receipt; its work follows that control envelope's own identity.
        const effectId = payload.kind === 'send-control'
            ? `${effect.effectId}:${encodeURIComponent(payload.msg.id.msgId)}`
            : effect.effectId;
        return computeALInboundWorkEntry({
            namespace: read.namespace,
            observedAtMs: facts.observedAtEpochMs,
            effectId,
            expireAtTimestamp,
            payload,
            carrier: effect.carrier,
            signsForRecipient: isALInboundRecipientReceiptIntent(effect, standing)
        });
    });
}

function toPreparedALInboundPlan(read: PrepareALInboundCommitBundleInput['read']): ALMessageHandlingPlan {
    return read.kind === 'incoming' ? read.plan : read.snapshot.plan;
}

/** Provenance covers its work; volatile terminal eligibility records the policy actually admitted. */
function toProvenanceMutations(
    input: PrepareALInboundCommitBundleInput,
    mutations: readonly ALInboundAdmissionMutation[],
    ownedWorkExpiries: readonly number[]
): readonly ALInboundAdmissionMutation[] {
    const { read } = input;
    const effective = toPreparedALInboundPlan(read).effective;
    return mutations.flatMap((mutation): readonly ALInboundAdmissionMutation[] => {
        if (mutation.kind !== 'set-msg-owner') {
            return [mutation];
        }
        const owner = {
            ...mutation,
            expireAtTimestamp: Math.max(mutation.expireAtTimestamp, ...ownedWorkExpiries)
        };
        const liveIdMarkerExpireAtTimestamp = computeALInboundLiveIdMarkerExpiryMs(
            read,
            effective,
            mutation.expireAtTimestamp
        );
        return liveIdMarkerExpireAtTimestamp === null
            ? [owner]
            : [owner, {
                kind: 'mark-terminal-volatile-msg-owner',
                msgId: owner.value.msgId,
                senderId: owner.value.senderId,
                liveIdMarker: { deliveredLocally: owner.value.deliveredLocally },
                liveIdMarkerExpireAtTimestamp
            }];
    });
}

/** The rows whose lifetime the canonical message must cover, exactly as the bundle validator reads them. */
function isOwnedWorkMutation(
    mutation: ALInboundAdmissionMutation
): mutation is Extract<ALInboundAdmissionMutation, {
    kind: 'set-buffered' | 'set-control-acks' | 'set-control-nacks' | 'set-control-pending' | 'set-control-owners';
}> {
    return mutation.kind === 'set-buffered' || mutation.kind === 'set-control-acks' ||
        mutation.kind === 'set-control-nacks' || mutation.kind === 'set-control-pending' ||
        mutation.kind === 'set-control-owners';
}

/**
 * The message is retained for exactly as long as the work that names it, never for a provenance
 * lifetime of its own: a bundle that owns no effect and no slot writes no canonical row at all.
 */
function toCanonicalMessageMutations(
    mutations: readonly ALInboundAdmissionMutation[],
    msg: ALMessage,
    ownedWorkExpiries: readonly number[]
): readonly ALInboundAdmissionMutation[] {
    if (ownedWorkExpiries.length === 0 || !mutations.some((mutation) => mutation.kind === 'set-msg-owner')) {
        return [];
    }
    const expireAtTimestamp = Math.max(...ownedWorkExpiries);
    return [{
        kind: 'set-inbound-message',
        value: { msgId: msg.id.msgId, senderId: msg.id.senderId, msg, retainUntilMs: expireAtTimestamp },
        expireAtTimestamp
    }];
}

/** The durable value of one effect intent: a control it sends becomes the envelope under this peer's own identity. */
export function prepareALInboundDurableEffect(input: PrepareALInboundDurableEffectInput): ALInboundDurableEffect {
    const { payload, facts, index } = input;
    const id: ALMessage['id'] = {
        v: AL_MESSAGE_ENVELOPE_VERSION,
        msgId: `${facts.controlIdPrefix}:${index}`,
        senderId: facts.selfPeerId,
        ts: facts.observedAtEpochMs,
        traceId: input.traceId
    };
    switch (payload.kind) {
        case 'send-ack':
            return {
                kind: 'send-control',
                msg: newALAckControlMessage(id, {
                    fromPeerId: facts.selfPeerId,
                    toPeerId: payload.toPeerId,
                    ackedMsgId: payload.ackedMsgId,
                    originPeerId: payload.originPeerId,
                    logicalRecipientPeerId: facts.selfPeerId,
                    status: payload.status,
                    observedAtEpochMs: facts.observedAtEpochMs,
                    carrier: input.carrier,
                    proof: null
                })
            };
        case 'send-nack':
            return {
                kind: 'send-control',
                msg: newALNackControlMessage(id, {
                    ...toControlOrdering(payload.ordering),
                    fromPeerId: facts.selfPeerId,
                    toPeerId: payload.toPeerId,
                    logicalRecipientPeerId: facts.selfPeerId,
                    originPeerId: input.originPeerId,
                    msgId: payload.msgId,
                    reason: payload.reason,
                    ...toALGapRequestNumberField(payload.gapRequestNumber),
                    ...(payload.reason === 'gap' ? { relayHopsLeft: facts.readGapNackRelayHops() } : {}),
                    observedAtEpochMs: facts.observedAtEpochMs,
                    proof: null
                })
            };
        case 'forward-control':
            return {
                kind: 'send-control',
                msg: toALForwardedReceiptControlMessage(id, payload.control, {
                    fromPeerId: facts.selfPeerId,
                    toPeerId: payload.toPeerId,
                    carrier: input.carrier
                })
            };
        case 'send-repair':
            return {
                kind: 'send-control',
                msg: newALRepairControlMessage(id, {
                    ...toControlOrdering(payload.ordering),
                    fromPeerId: facts.selfPeerId,
                    toPeerId: payload.toPeerId,
                    msgId: payload.msgId,
                    reason: payload.reason,
                    ...toALGapRequestNumberField(payload.gapRequestNumber),
                    observedAtEpochMs: facts.observedAtEpochMs
                })
            };
        case 'dispatch-local':
        case 'forward-message':
        case 'release-buffered':
        case 'renew-gap':
            return payload;
    }
}

function toControlOrdering(ordering: ALOrderingObservation | undefined): ALInboundControlOrdering {
    return {
        ...(ordering?.trackKey === undefined ? {} : { orderingKey: ordering.trackKey }),
        ...(ordering?.expectedSeq === undefined ? {} : { expectedSeq: ordering.expectedSeq }),
        ...(ordering === undefined ? {} : { missingRanges: ordering.missingRanges })
    };
}

function computeDeliveryOwnerMutations(
    input: PrepareALInboundCommitBundleInput,
    effects: readonly ALInboundDurableEffectWrite[]
): readonly ALInboundAdmissionMutation[] {
    const mutations = [...input.mutations];
    const snapshots = input.read.kind === 'incoming' ? input.read.bufferedSnapshots : [input.read.snapshot];
    for (const effect of effects) {
        const payload = effect.payload;
        if (payload.kind !== 'dispatch-local' && payload.kind !== 'release-buffered') {
            continue;
        }
        const pendingIndex = mutations.findIndex((mutation) =>
            mutation.kind === 'set-buffered' && ownsALInboundDeliverySlot(payload, mutation.snapshot)
        );
        const pending = mutations[pendingIndex];
        if (pending?.kind === 'set-buffered') {
            // This bundle also writes the owner row of the slot it is creating, so its expiry already covers it.
            mutations[pendingIndex] = toALInboundDeliveryOwnerMutation(
                pending.snapshot,
                effect.effectId,
                effect.expireAtTimestamp
            );
            continue;
        }
        const stored = snapshots.find((candidate) => ownsALInboundDeliverySlot(payload, candidate));
        if (stored === undefined) {
            continue;
        }
        // A slot must never outlive the owner row it names; only that row's own bundle re-extends it.
        mutations.push(
            toALInboundDeliveryOwnerMutation(
                stored,
                effect.effectId,
                Math.min(effect.expireAtTimestamp, stored.ownerRetainUntilMs)
            )
        );
    }
    return mutations;
}

/** `snapshot`'s slot, owned by the delivery row `effectId`, until `expireAtTimestamp`. */
export function toALInboundDeliveryOwnerMutation(
    snapshot: ALInboundOrderedDeliverySnapshot,
    effectId: string,
    expireAtTimestamp: number
): ALInboundAdmissionMutation {
    return {
        kind: 'set-buffered',
        snapshot: {
            trackKey: snapshot.trackKey,
            seq: snapshot.seq,
            msg: snapshot.msg,
            plan: snapshot.plan,
            carrier: snapshot.carrier,
            copyCarriers: snapshot.copyCarriers,
            completesThrough: snapshot.completesThrough,
            delivery: { effectId, untilMs: expireAtTimestamp }
        },
        expireAtTimestamp
    };
}

/** Retain completion evidence for the full lifetime of every admitted dependency on its track. */
function computeDeliveryProgressRetention(
    input: PrepareALInboundCommitBundleInput,
    mutations: readonly ALInboundAdmissionMutation[]
): readonly ALInboundAdmissionMutation[] {
    const { read } = input;
    const observed = read.observations.deliveryProgress;
    if (read.kind !== 'incoming' || observed === undefined) {
        return [];
    }
    const buffered = mutations.filter((mutation) => mutation.kind === 'set-buffered');
    if (buffered.length === 0 && !mutations.some((mutation) => mutation.kind === 'set-ordering')) {
        return [];
    }
    const completedThrough = observed.value?.completedThrough ?? 0;
    const witnessed = read.orderingAcceptance.observation.status === 'witnessed'
        ? read.orderingAcceptance.nextSnapshot
        : undefined;
    return [toALInboundDeliveryProgressRetention({
        observed,
        completedThrough: witnessed === undefined ? completedThrough : computeALInboundWitnessedCompletedThrough({
            completedThrough,
            previousPosition: read.observations.ordering?.snapshot?.lastContiguousSeq ?? 0,
            witnessedPosition: witnessed.lastContiguousSeq
        }),
        nowMs: read.nowMs,
        orderingTrackTtlMs: read.orderingTrackTtlMs,
        slots: buffered
    })];
}

export interface ToALInboundDeliveryProgressRetentionInput {
    /** The progress row as the bundle read it. */
    readonly observed: NonNullable<ALInboundAdmissionObservations['deliveryProgress']>;
    readonly completedThrough: number;
    readonly nowMs: number;
    readonly orderingTrackTtlMs: number;
    /** The slots the bundle writes on the track. */
    readonly slots: readonly ALInboundAdmissionMutation[];
}

/** The track's progress at `completedThrough`, kept as long as the track and every slot the bundle writes on it. */
export function toALInboundDeliveryProgressRetention(
    input: ToALInboundDeliveryProgressRetentionInput
): ALInboundAdmissionMutation {
    const { observed } = input;
    return {
        kind: 'set-delivery-progress',
        trackKey: observed.trackKey,
        value: {
            completedThrough: input.completedThrough,
            expireAtTimestamp: Math.max(
                observed.value?.expireAtTimestamp ?? 0,
                input.nowMs + input.orderingTrackTtlMs,
                ...input.slots.flatMap((mutation) =>
                    mutation.kind === 'set-buffered' ? [mutation.expireAtTimestamp] : []
                )
            )
        }
    };
}
