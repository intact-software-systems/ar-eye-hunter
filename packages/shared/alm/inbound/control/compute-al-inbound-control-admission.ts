import type {
    ALAckPayload,
    ALCompletedPendingAck,
    ALControlAcceptance,
    ALNackPayload,
    ALPendingAckSnapshot
} from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../../ALStoreRetention.ts';
import { resolveExpireAtTimestampWithFallback, toExpireAtTimestampFromNow } from '../../ALStoreRetention.ts';
import type {
    ALInboundAdmissionObservations,
    ALInboundCommitBundle,
    ALInboundControlOwnerIndex,
    ALInboundMessageOwner
} from '../al-inbound-admission-store.ts';
import type { ALInboundDurableEffectWrite } from '../al-inbound-work-entry.ts';
import { acceptALPendingAckPayload } from '../transition-al-pending-ack.ts';
import type { AcksControlValue, PendingControlValue } from './al-inbound-control-rows.ts';
import {
    toALReceiptAckSubject,
    toALReceiptStatementHistory,
    type ALReceiptStatementHistory
} from './is-al-same-receipt-statement.ts';
import { toALInboundUpwardControlWork, type ALInboundUpwardControl } from './to-al-inbound-upward-control-work.ts';
import { validateALInboundAcknowledgement } from './validate-al-inbound-control-admission.ts';

export interface ALInboundControlAdmissionRead {
    readonly namespace: string;
    /**
     * The acknowledgements one child stated about one message in one control, stamped with the carrier it arrived on:
     * one or more.
     */
    readonly arrived: readonly ALAckPayload[];
    readonly controlOwners: ALInboundControlOwnerIndex;
    readonly owner: ALInboundMessageOwner;
    readonly pending: ALPendingAckSnapshot | undefined;
    readonly acks: readonly ALAckPayload[];
    readonly nacks: readonly ALNackPayload[];
    readonly nowMs: number;
    readonly controlMsgId: string;
    readonly traceId: string;
}

export interface ALInboundControlAdmissionCandidate {
    readonly read: ALInboundControlAdmissionRead;
    /** Why each refused acknowledgement was refused; the others are admitted without it. */
    readonly refusals: readonly (readonly ALMessageRejection[])[];
    readonly acks: AcksControlValue;
    readonly pending: PendingControlValue | undefined;
    /** The controls this admission sends toward the origin: the child ACKs it forwards, then its own if it completed. */
    readonly upwardEffects: readonly ALInboundDurableEffectWrite[];
    readonly acceptance: ALControlAcceptance;
    readonly controlExpireAtTimestamp: number;
    readonly pendingExpireAtTimestamp: number;
}

/**
 * What the acknowledgements judged so far left: the row's state and history, and what goes upward. The history keeps
 * its subjects, so one frame encodes the signed content of a statement at most once.
 */
interface ALInboundAcknowledgementFold {
    readonly pending: ALPendingAckSnapshot | undefined;
    readonly history: ALReceiptStatementHistory;
    readonly forwarded: readonly ALAckPayload[];
    readonly completed: ALCompletedPendingAck | undefined;
    readonly refusals: readonly (readonly ALMessageRejection[])[];
}

export function computeALInboundControlAdmission(
    read: ALInboundControlAdmissionRead,
    retention: NormalizedALRuntimeStoreRetentionConfig
): ALInboundControlAdmissionCandidate {
    const { pending, history, forwarded, completed, refusals } = read.arrived.reduce(
        (fold, ack) => foldAcknowledgement(read, fold, ack),
        {
            pending: read.pending,
            history: toALReceiptStatementHistory(read.acks, read.nacks),
            forwarded: [],
            completed: undefined,
            refusals: []
        } as ALInboundAcknowledgementFold
    );
    return {
        read,
        refusals,
        acks: { kind: 'acks', values: history.acks.map(({ control }) => control.payload) },
        pending: pending === undefined ? undefined : { kind: 'pending', value: pending },
        upwardEffects: computeUpwardAcknowledgementWork(read, { pending, forwarded, completed }, retention),
        acceptance: {
            handled: true,
            completedPendingAcks: completed ? [completed] : []
        },
        controlExpireAtTimestamp: toExpireAtTimestampFromNow(retention.controlHistoryTtlMs, read.nowMs),
        pendingExpireAtTimestamp: resolveExpireAtTimestampWithFallback(
            pending?.expireAtTimestamp,
            retention.controlPendingTtlMs,
            read.nowMs
        )
    };
}

/** One acknowledgement judged against what those before it left, as if each had come alone. */
function foldAcknowledgement(
    read: ALInboundControlAdmissionRead,
    fold: ALInboundAcknowledgementFold,
    ack: ALAckPayload
): ALInboundAcknowledgementFold {
    const { pending, history } = fold;
    const subject = toALReceiptAckSubject(ack);
    const issues = validateALInboundAcknowledgement({ ack: subject, pending, history, owner: read.owner });
    if (issues.length > 0) {
        return { ...fold, refusals: [...fold.refusals, issues] };
    }
    const transition = acceptALPendingAckPayload({ current: pending, history, ack: subject });
    const forwards = transition.relayedRecipientPeerIds.length > 0 || transition.relayedOutsidePeerIds.length > 0;
    return {
        ...fold,
        pending: transition.pending,
        history: {
            ...history,
            acks: [...history.acks.slice(-(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1)), subject]
        },
        forwarded: forwards ? [...fold.forwarded, ack] : fold.forwarded,
        completed: transition.completed ?? fold.completed
    };
}

/** One conditional commit: the acknowledgement history, its pending row, and the controls sent upstream. */
export function toALInboundControlCommitBundle(
    candidate: ALInboundControlAdmissionCandidate
): ALInboundCommitBundle {
    const { arrived: [first], owner } = candidate.read;
    const msgId = first!.ackedMsgId;
    return {
        admissionExpiresAtMs: null,
        senderId: owner.senderId,
        observations: toALInboundControlObservations(msgId, candidate.read),
        mutations: [
            {
                kind: 'set-control-acks',
                msgId,
                senderId: owner.senderId,
                value: candidate.acks,
                expireAtTimestamp: candidate.controlExpireAtTimestamp
            },
            // A candidate without a row never validates: an acknowledgement is admitted only against its row.
            ...(candidate.pending === undefined ? [] : [{
                kind: 'set-control-pending' as const,
                msgId,
                senderId: owner.senderId,
                value: candidate.pending,
                expireAtTimestamp: candidate.pendingExpireAtTimestamp
            }])
        ],
        durableEffects: candidate.upwardEffects
    };
}

/** The rows a child's control decided on, which the conditional commit observes unchanged. */
export type ALInboundControlObservationSurface =
    & Pick<ALInboundControlAdmissionRead, 'owner' | 'pending' | 'acks' | 'nacks'>
    & Readonly<{ controlOwners: ALInboundControlOwnerIndex | undefined; }>;

export function toALInboundControlObservations(
    msgId: string,
    surface: ALInboundControlObservationSurface
): ALInboundAdmissionObservations {
    return {
        msgId,
        senderId: surface.owner.senderId,
        messageOwner: surface.owner,
        dedup: undefined,
        claim: undefined,
        ordering: undefined,
        buffered: undefined,
        deliveryProgress: undefined,
        supersedence: {},
        pendingAck: surface.pending,
        acks: surface.acks,
        nacks: surface.nacks,
        controlOwners: surface.controlOwners,
        storedMessage: undefined,
        liveIdMarker: undefined,
        firstSent: undefined
    };
}

/**
 * The relay forwards a child's ACK when it relays a recipient or records one outside, the hop-end that implies its
 * `not-subscribed` NACK; the two never coincide. All it forwards of one control goes in one work row, then its own
 * terminal ACK, which it signs, in another once its row completed (D40).
 */
function computeUpwardAcknowledgementWork(
    read: ALInboundControlAdmissionRead,
    { pending, forwarded, completed }: Pick<ALInboundAcknowledgementFold, 'pending' | 'forwarded' | 'completed'>,
    retention: NormalizedALRuntimeStoreRetentionConfig
): readonly ALInboundDurableEffectWrite[] {
    if (pending === undefined) {
        return [];
    }
    const { ackedMsgId, toPeerId } = read.arrived[0]!;
    const controls: readonly ALInboundUpwardControl[] = [
        ...(forwarded.length === 0 ? [] : [{ kind: 'forwarded-acks' as const, acks: forwarded }]),
        ...(completed === undefined ? [] : [{ kind: 'own-ack' as const, status: completed.status }])
    ];
    return toALInboundUpwardControlWork(
        {
            namespace: read.namespace,
            msgId: ackedMsgId,
            owner: read.owner,
            relayPeerId: toPeerId,
            pending,
            nowMs: read.nowMs,
            controlMsgId: read.controlMsgId,
            traceId: read.traceId
        },
        controls,
        retention
    );
}
