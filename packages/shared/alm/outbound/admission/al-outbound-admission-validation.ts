import type { ALNackReason } from '../../../al-contracts/al-control.ts';
import {
    requireOptionalPersistedALNonEmptyString,
    requireOptionalPersistedALUniqueStringArray,
    requirePersistedALBoolean,
    requirePersistedALNonEmptyString,
    requirePersistedALSafeInteger,
    type PersistedALRecord,
    type PersistedALValue
} from '../../../al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import type { ALStoreDurability } from '../../../al-contracts/al-policy.ts';
import type { ALReceiptProofKeys } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { isALLogicalReceiptMode } from '../../../al-contracts/validate-al-ack-support.ts';
import { decodeGroupPresencePublicationKey } from '../../../api/group-presence/decode-group-presence-publication-key.ts';
import type { StateScope } from '../../../api/state-types.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionCountRecord,
    decodeALAdmissionRecord,
    decodeALAdmissionString
} from '../../al-admission-value-validation.ts';
import type {
    ALOutboundNotYetInSyncRetrySnapshot,
    ALOutboundPendingAckSnapshot,
    ALOutboundRepairAttemptSnapshot
} from '../../al-runtime-state-snapshots.ts';
import { isALTerminalNackReason } from '../../delivery/is-al-terminal-nack-reason.ts';
import { decodeALOutboundMessageReference, type ALOutboundMessageReference } from '../al-outbound-canonical-message.ts';
import type { ALOutboundDispatchPlan } from '../al-outbound-message-runtime.ts';
import { decodeALOutboundSendAttemptIdentity, toALOutboundEffectId } from '../to-al-outbound-effect-id.ts';
import {
    decodeALOutboundAdmittedConnections,
    type ALOutboundAdmittedConnection
} from './admitted-connections/al-outbound-admitted-connections.ts';
import { decodeALAccountViewAuthority, type ALAccountViewAuthority } from './al-outbound-scope-authority.ts';
import {
    decodeALSessionInvalidationAuthority,
    type ALSessionInvalidationAuthority
} from './al-session-invalidation-authority.ts';
import { decodeALOutboundSentPositionRecord } from './decode-al-outbound-track-position-row.ts';

export interface ALStoredOutboundMessage {
    readonly msgId: string;
    readonly reference: ALOutboundMessageReference;
    readonly supersedenceKey: string | undefined;
    readonly unicastPeerId: string | null;
    readonly orderingTrackKey: string | null;
    readonly orderingSeq: number | null;
    /**
     * Each recorded recipient's position on the track as the row's first recording read it, `0` for one never sent
     * the track; every later copy of the row derives that recipient's entry from it. `null`: nothing recorded.
     */
    readonly sentPositions: Readonly<Record<string, number>> | null;
    readonly policy: ALOutboundCapturedPolicy;
    readonly creationExpiry: string;
    /**
     * The send rows every dispatch of the message wrote, each written in the commit that wrote the send: a latest-wins
     * replacement reads them to learn whether a carrier was handed the message.
     */
    readonly sendEffectIds: readonly string[];
    /** The sender stated a terminal settlement for the message: nothing more is sent, retried or repaired for it. */
    readonly ended: boolean;
    /**
     * Kept only on a recorded row a hand-over ended: the recorded recipients a send of this pair may have put the
     * message on the wire toward, or that answered it, as that end read its sends and receipt. A WS dequeue that
     * dropped one of them notes no dropped position for it (ruled 2026-12-19). Absent: any recipient may hold it.
     */
    readonly mayHoldPeerIds?: readonly string[];
}

/**
 * The sent row as it is written, sparse: `sentPositions` only once a recording kept them, and `ended` only once the
 * message has ended. An absent `sentPositions` is a row that recorded nothing; an absent `ended`, a message that has not
 * ended.
 */
export type ALStoredOutboundMessageRow = Omit<ALStoredOutboundMessage, 'sentPositions' | 'ended'> & {
    readonly sentPositions?: Readonly<Record<string, number>>;
    readonly ended?: true;
};

export interface ALOutboundCapturedPolicy {
    /** Whether the copy outlives the volatile lane; the row keeps no finer lane. */
    readonly persist: boolean;
    readonly ackTracking: NonNullable<ALOutboundDispatchPlan<never>['ackTracking']> | null;
    readonly retryTracking: NonNullable<ALOutboundDispatchPlan<never>['retryTracking']> | null;
    readonly repairTracking: NonNullable<ALOutboundDispatchPlan<never>['repairTracking']> | null;
    readonly supersedenceTracking: NonNullable<ALOutboundDispatchPlan<never>['supersedenceTracking']> | null;
    /** The carrier the send hands over to after admission; `null` for every send but an RTC leg with a WS fallback. */
    readonly fallbackCarrier: 'ws' | null;
    /** Kept only for an admission whose outbound owns its track's sequence, so a retained replay owns it too. */
    readonly mintsSequence?: true;
    /** Kept only for an admission that records its recipients' sent positions, so a retained replay records too. */
    readonly recordsSentPositions?: readonly string[];
    /** Kept only for a message a server admitted to an audience; absent for every other message. */
    readonly admittedAudience?: readonly string[];
    /**
     * Kept exactly on a granted topic's row: the connection generation each admitted session's subscription asserted at
     * route, keyed within the admitted audience. A dispatch step sends a session only while its live subscription
     * asserts the same generation; an admitted session without an entry is never sent.
     */
    readonly admittedConnectionGenerationIds?: Readonly<Record<string, string>>;
    /**
     * The connection the producer admitted for each audience session, keyed within the admitted audience; absent when
     * the producer named none.
     */
    readonly admittedConnections?: Readonly<Record<string, ALOutboundAdmittedConnection>>;
    /** On the origin's logically receipted RTC row: the first key record a plan stated, by keyed counted recipient; never replaced. */
    readonly receiptProofKeys?: ALReceiptProofKeys;
    readonly recipientScope?: StateScope;
    readonly principalTargetId?: string;
    readonly sessionInvalidation?: ALSessionInvalidationAuthority;
    readonly accountView?: ALAccountViewAuthority;
}

export function captureALOutboundPolicy<TPrepared>(plan: ALOutboundDispatchPlan<TPrepared>): ALOutboundCapturedPolicy {
    return {
        persist: plan.lane !== 'volatile',
        ackTracking: plan.ackTracking ?? null,
        retryTracking: plan.retryTracking ?? null,
        repairTracking: plan.repairTracking ?? null,
        supersedenceTracking: plan.supersedenceTracking ?? null,
        fallbackCarrier: plan.fallbackCarrier ?? null,
        ...(plan.mintsSequence ? { mintsSequence: true } : {}),
        ...(plan.recordsSentPositions === undefined ? {} : { recordsSentPositions: plan.recordsSentPositions }),
        ...(plan.admittedAudience === undefined ? {} : { admittedAudience: plan.admittedAudience }),
        ...(plan.admittedConnectionGenerationIds === undefined
            ? {}
            : { admittedConnectionGenerationIds: plan.admittedConnectionGenerationIds }),
        ...(plan.admittedConnections === undefined ? {} : { admittedConnections: plan.admittedConnections }),
        ...(plan.receiptProofKeys === undefined ? {} : { receiptProofKeys: plan.receiptProofKeys }),
        ...(plan.accountView === undefined ? {} : { accountView: decodeALAccountViewAuthority(plan.accountView) }),
        ...(plan.sessionInvalidation === undefined
            ? {}
            : { sessionInvalidation: decodeALSessionInvalidationAuthority(plan.sessionInvalidation) }),
        ...(plan.recipientScope === undefined
            ? {}
            : { recipientScope: decodeALOutboundRecipientScope(plan.recipientScope) }),
        ...(plan.principalTargetId === undefined ? {} : { principalTargetId: plan.principalTargetId })
    };
}

/**
 * A sent message keeps the policy of its first dispatch, except the next hops of its acknowledgement: a
 * retry that re-plans the receipt records the hops of the local view it planned over, so a settlement
 * names the hops of the latest tree, never those of a tree that has changed since. The sent policy adopts the first key
 * record a plan states and never replaces it.
 */
export function toALOutboundSentPolicy<TPrepared>(
    stored: ALOutboundCapturedPolicy | undefined,
    plan: ALOutboundDispatchPlan<TPrepared>
): ALOutboundCapturedPolicy {
    if (stored === undefined) {
        return captureALOutboundPolicy(plan);
    }
    const tracking = plan.ackTracking;
    const keyed = stored.receiptProofKeys === undefined && plan.receiptProofKeys !== undefined
        ? { ...stored, receiptProofKeys: plan.receiptProofKeys }
        : stored;
    return tracking?.expectedPeerIdsUpdate === 'replace' && keyed.ackTracking
        ? { ...keyed, ackTracking: { ...keyed.ackTracking, nextHopPeerIds: tracking.nextHopPeerIds } }
        : keyed;
}

export function toALOutboundCapturedLane(policy: ALOutboundCapturedPolicy): ALStoreDurability {
    return policy.persist ? 'durable' : 'volatile';
}

export function applyALOutboundCapturedPolicy<TPrepared>(
    plan: ALOutboundDispatchPlan<TPrepared>,
    policy: ALOutboundCapturedPolicy
): ALOutboundDispatchPlan<TPrepared> {
    return {
        ...plan,
        lane: policy.persist === (plan.lane !== 'volatile') ? plan.lane : toALOutboundCapturedLane(policy),
        ackTracking: policy.ackTracking
            ? {
                ...policy.ackTracking,
                expectedPeerIds: plan.ackTracking?.expectedPeerIds ??
                    (isALLogicalReceiptMode(policy.ackTracking.mode)
                        ? policy.ackTracking.expectedPeerIds
                        : plan.receiptNextHopPeerIds ?? []),
                expectedPeerIdsUpdate: plan.ackTracking?.expectedPeerIdsUpdate,
                nextHopPeerIds: plan.ackTracking?.nextHopPeerIds ?? plan.receiptNextHopPeerIds ?? []
            }
            : undefined,
        retryTracking: policy.retryTracking ?? undefined,
        repairTracking: policy.repairTracking ?? undefined,
        supersedenceTracking: policy.supersedenceTracking ?? undefined,
        fallbackCarrier: policy.fallbackCarrier ?? undefined,
        admittedAudience: policy.admittedAudience,
        admittedConnectionGenerationIds: policy.admittedConnectionGenerationIds,
        admittedConnections: policy.admittedConnections,
        recipientScope: policy.recipientScope,
        principalTargetId: policy.principalTargetId,
        sessionInvalidation: policy.sessionInvalidation,
        accountView: policy.accountView
    };
}

export function decodeALOutboundSentMessage(value: unknown, expectedMsgId: string): ALStoredOutboundMessage {
    const snapshot = decodeALAdmissionRecord(value, [
        'msgId',
        'reference',
        'unicastPeerId',
        'orderingTrackKey',
        'orderingSeq',
        'policy',
        'creationExpiry',
        'sendEffectIds'
    ], ['supersedenceKey', 'sentPositions', 'ended', 'mayHoldPeerIds']);
    const reference = decodeALOutboundMessageReference(snapshot.reference);
    if (snapshot.msgId !== expectedMsgId || reference.msgId !== expectedMsgId) {
        throw new TypeError('Persisted AL outbound message identity does not match its slot');
    }
    requireOptionalPersistedALNonEmptyString(snapshot.supersedenceKey, 'outbound supersedence key');
    requireOptionalPersistedALNonEmptyString(snapshot.unicastPeerId ?? undefined, 'outbound unicast peer');
    requireOptionalPersistedALNonEmptyString(snapshot.orderingTrackKey ?? undefined, 'outbound ordering track');
    if (snapshot.orderingSeq !== null) {
        requirePersistedALSafeInteger(snapshot.orderingSeq, 0, 'outbound ordering sequence');
    }
    requirePersistedALNonEmptyString(snapshot.creationExpiry, 'outbound creation expiry observation');
    requireOptionalPersistedALUniqueStringArray(snapshot.sendEffectIds, 'outbound send effect ids');
    decodeALOutboundCapturedPolicy(snapshot.policy);
    if (snapshot.ended !== undefined && snapshot.ended !== true) {
        throw new TypeError('Persisted AL outbound message end marker is invalid');
    }
    const sentPositions = decodeALOutboundSentPositionRecord(snapshot.sentPositions);
    decodeALOutboundMayHoldPeerIds(snapshot.mayHoldPeerIds, sentPositions);
    return { ...value as ALStoredOutboundMessage, reference, sentPositions, ended: snapshot.ended === true };
}

/** A hand-over's stamp names only recipients the row records, so it is no longer than the record. */
function decodeALOutboundMayHoldPeerIds(
    value: PersistedALValue | undefined,
    sentPositions: Readonly<Record<string, number>> | null
): void {
    requireOptionalPersistedALUniqueStringArray(value, 'outbound may-hold recipients');
    if (
        value !== undefined &&
        (sentPositions === null || (value as readonly string[]).some((id) => !Object.hasOwn(sentPositions, id)))
    ) {
        throw new TypeError('Persisted AL outbound may-hold recipients name a recipient the row does not record');
    }
}

export function decodeALOutboundCapturedPolicy(value: unknown): ALOutboundCapturedPolicy {
    const policy = decodeALAdmissionRecord(value, [
        'persist',
        'ackTracking',
        'retryTracking',
        'repairTracking',
        'supersedenceTracking',
        'fallbackCarrier'
    ], [
        'mintsSequence',
        'recordsSentPositions',
        'admittedAudience',
        'admittedConnectionGenerationIds',
        'admittedConnections',
        'receiptProofKeys',
        'recipientScope',
        'principalTargetId',
        'sessionInvalidation',
        'accountView'
    ]);
    if (policy.accountView !== undefined) {
        decodeALOutboundCapturedAccountView(policy);
    }
    if (policy.mintsSequence !== undefined && policy.mintsSequence !== true) {
        throw new TypeError('Captured sequence minting is invalid');
    }
    if (policy.sessionInvalidation !== undefined) {
        decodeALSessionInvalidationAuthority(policy.sessionInvalidation);
        if (policy.recipientScope !== undefined) {
            throw new TypeError('Session-global authority cannot carry a scoped authority');
        }
    }
    requireOptionalPersistedALUniqueStringArray(policy.recordsSentPositions, 'captured recorded recipients');
    decodeALOutboundCapturedFrozenAudience(policy);
    if (policy.receiptProofKeys !== undefined) {
        decodeALOutboundCapturedReceiptProofKeys(policy.receiptProofKeys);
    }
    if (policy.recipientScope !== undefined) {
        decodeALOutboundRecipientScope(policy.recipientScope);
    }
    if (policy.principalTargetId !== undefined) {
        requirePersistedALNonEmptyString(policy.principalTargetId, 'captured principal target');
        if (policy.recipientScope === undefined || policy.admittedAudience === undefined) {
            throw new TypeError('Captured principal target requires scope and frozen audience');
        }
    }
    if (typeof policy.persist !== 'boolean') {
        throw new TypeError('Captured outbound persistence policy is invalid');
    }
    if (policy.fallbackCarrier !== 'ws' && policy.fallbackCarrier !== null) {
        throw new TypeError('Captured fallback carrier is invalid');
    }
    if (policy.ackTracking !== null) {
        decodeALOutboundCapturedAcknowledgement(policy.ackTracking);
    }
    decodeALOutboundCapturedRetry(policy.retryTracking);
    decodeALOutboundCapturedRepair(policy.repairTracking);
    decodeALOutboundCapturedSupersedence(policy.supersedenceTracking);
    return value as ALOutboundCapturedPolicy;
}

/** Account-view authority stands alone, beside no scoped, session or frozen audience authority. */
function decodeALOutboundCapturedAccountView(policy: PersistedALRecord): void {
    decodeALAccountViewAuthority(policy.accountView);
    if (
        policy.recipientScope !== undefined || policy.principalTargetId !== undefined ||
        policy.sessionInvalidation !== undefined || policy.admittedAudience !== undefined ||
        policy.admittedConnectionGenerationIds !== undefined || policy.admittedConnections !== undefined
    ) {
        throw new TypeError('Account-view authority cannot carry scoped, session or frozen audience authority');
    }
}

/** The audience a captured policy froze, and the generations and connections it records within that audience alone. */
function decodeALOutboundCapturedFrozenAudience(policy: PersistedALRecord): void {
    const admittedAudience = requireOptionalPersistedALUniqueStringArray(
        policy.admittedAudience,
        'captured admitted audience'
    );
    if (policy.admittedConnectionGenerationIds !== undefined) {
        decodeALOutboundCapturedConnectionGenerations(policy.admittedConnectionGenerationIds, admittedAudience);
    }
    if (policy.admittedConnections !== undefined) {
        decodeALOutboundAdmittedConnections(policy.admittedConnections, admittedAudience);
    }
}

function decodeALOutboundCapturedConnectionGenerations(
    value: PersistedALValue,
    admittedAudience: readonly string[] | undefined
): void {
    if (admittedAudience === undefined) {
        throw new TypeError('Captured connection generations require a frozen audience');
    }
    const generations = decodeALAdmissionRecord(value, [], admittedAudience);
    for (const generation of Object.values(generations)) {
        requirePersistedALNonEmptyString(generation, 'captured connection generation');
    }
}

/** Each record key is a non-empty session id, its key decoded as a presence row's is: a 43-character key id and a public P-256 JWK. */
function decodeALOutboundCapturedReceiptProofKeys(value: PersistedALValue): void {
    const keys = decodeALAdmissionRecord(
        value,
        [],
        typeof value === 'object' && value !== null ? Object.keys(value) : []
    );
    for (const [sessionId, key] of Object.entries(keys)) {
        requirePersistedALNonEmptyString(sessionId, 'captured receipt proof key session');
        if (key === null || decodeGroupPresencePublicationKey(key).left !== undefined) {
            throw new TypeError('Captured receipt proof key is invalid');
        }
    }
}

function decodeALOutboundCapturedRetry(value: PersistedALValue | undefined): void {
    if (value === null) {
        return;
    }
    const retry = decodeALAdmissionRecord(value, ['enabled', 'maxAttempts'], ['retryDelayMs']);
    requirePersistedALBoolean(retry.enabled, 'captured retry tracking flag');
    requirePersistedALSafeInteger(retry.maxAttempts, 0, 'captured retry attempts');
    if (retry.retryDelayMs !== undefined) {
        requirePersistedALSafeInteger(retry.retryDelayMs, 0, 'captured retry delay');
    }
}

function decodeALOutboundCapturedRepair(value: PersistedALValue | undefined): void {
    if (value === null) {
        return;
    }
    const repair = decodeALAdmissionRecord(value, ['enabled', 'algo', 'maxAttempts']);
    requirePersistedALBoolean(repair.enabled, 'captured repair tracking flag');
    requirePersistedALSafeInteger(repair.maxAttempts, 0, 'captured repair attempts');
    if (repair.algo !== 'none' && repair.algo !== 'retransmit') {
        throw new TypeError('Captured repair algorithm is invalid');
    }
}

function decodeALOutboundCapturedSupersedence(value: PersistedALValue | undefined): void {
    if (value === null) {
        return;
    }
    const supersedence = decodeALAdmissionRecord(value, ['enabled', 'algo'], ['key', 'replacesMsgId']);
    requirePersistedALBoolean(supersedence.enabled, 'captured supersedence tracking flag');
    requireOptionalPersistedALNonEmptyString(supersedence.key, 'captured supersedence key');
    requireOptionalPersistedALNonEmptyString(supersedence.replacesMsgId, 'captured replaced message');
    if (supersedence.algo !== 'none' && supersedence.algo !== 'latest-wins') {
        throw new TypeError('Captured supersedence algorithm is invalid');
    }
}

export function decodeALOutboundPendingAck(value: unknown, expectedMsgId: string): ALOutboundPendingAckSnapshot {
    const fields = [
        'msgId',
        'mode',
        'expectedPeerIds',
        'ackedPeerIds',
        'outsideAudiencePeerIds',
        'refusedPeers',
        'timeoutMs',
        'maxAttempts',
        'attempts',
        'deadlineAtMs',
        'firstAttempt'
    ];
    const snapshot = decodeALAdmissionRecord(value, fields);
    requirePersistedALNonEmptyString(snapshot.msgId, 'pending acknowledgement message id');
    if (snapshot.msgId !== expectedMsgId) {
        throw new TypeError('Persisted AL pending acknowledgement identity does not match its slot');
    }
    requirePersistedALReceiptMode(snapshot.mode, 'pending acknowledgement mode');
    if (
        snapshot.expectedPeerIds === undefined || snapshot.ackedPeerIds === undefined ||
        snapshot.outsideAudiencePeerIds === undefined
    ) {
        throw new TypeError('Persisted AL pending acknowledgement peer arrays are missing');
    }
    requireOptionalPersistedALUniqueStringArray(snapshot.expectedPeerIds, 'expected acknowledgement peers');
    requireOptionalPersistedALUniqueStringArray(snapshot.ackedPeerIds, 'acknowledged peers');
    requireOptionalPersistedALUniqueStringArray(snapshot.outsideAudiencePeerIds, 'outside-audience peers');
    requirePersistedALReceiptRefusals(snapshot.refusedPeers);
    requirePersistedALSafeInteger(snapshot.timeoutMs, 0, 'acknowledgement timeout');
    requirePersistedALSafeInteger(snapshot.maxAttempts, 0, 'acknowledgement maximum attempts');
    requirePersistedALSafeInteger(snapshot.attempts, 0, 'acknowledgement attempts');
    requirePersistedALSafeInteger(snapshot.deadlineAtMs, 0, 'acknowledgement deadline');
    if (snapshot.firstAttempt !== null) {
        decodeALOutboundSendAttemptIdentity(
            decodeALAdmissionRecord(snapshot.firstAttempt, ['attemptIdentity', 'phase']),
            'receipt first attempt'
        );
    }
    return value as ALOutboundPendingAckSnapshot;
}

export function decodeALOutboundRepairAttempt(value: unknown, expectedMsgId: string): ALOutboundRepairAttemptSnapshot {
    const snapshot = decodeALAdmissionRecord(value, ['msgId', 'attemptsByRequester']);
    requirePersistedALNonEmptyString(snapshot.msgId, 'repair attempt message id');
    if (snapshot.msgId !== expectedMsgId) {
        throw new TypeError('Persisted AL repair attempt identity does not match its slot');
    }
    return {
        msgId: snapshot.msgId as string,
        attemptsByRequester: decodeALAdmissionCountRecord(snapshot.attemptsByRequester, 'outbound repair attempts')
    };
}

export function decodeALOutboundNotYetInSyncRetry(
    value: unknown,
    expectedMsgId: string
): ALOutboundNotYetInSyncRetrySnapshot {
    const snapshot = decodeALAdmissionRecord(value, ['msgId', 'attempts', 'pendingEffectId']);
    requirePersistedALNonEmptyString(snapshot.msgId, 'not-yet-in-sync retry message id');
    if (snapshot.msgId !== expectedMsgId) {
        throw new TypeError('Persisted AL not-yet-in-sync retry identity does not match its slot');
    }
    requirePersistedALSafeInteger(snapshot.attempts, 1, 'not-yet-in-sync retry attempts');
    requirePersistedALNonEmptyString(snapshot.pendingEffectId, 'not-yet-in-sync retry effect id');
    const expectedEffectId = toALOutboundEffectId([
        'nack-retry',
        expectedMsgId,
        'not-yet-in-sync',
        snapshot.attempts as number
    ]);
    if (snapshot.pendingEffectId !== expectedEffectId) {
        throw new TypeError('Persisted AL not-yet-in-sync retry effect identity does not match its snapshot');
    }
    return value as ALOutboundNotYetInSyncRetrySnapshot;
}

/** One entry per peer, each a terminal NACK reason: the only refusals a receipt row records. */
function requirePersistedALReceiptRefusals(value: PersistedALValue | undefined): void {
    const peerIds = decodeALAdmissionArray(value, (entry) => {
        const refusal = decodeALAdmissionRecord(entry, ['peerId', 'reason']);
        requirePersistedALNonEmptyString(refusal.peerId, 'refused peer');
        if (typeof refusal.reason !== 'string' || !isALTerminalNackReason(refusal.reason as ALNackReason)) {
            throw new TypeError('Persisted AL refusal reason is not a terminal NACK reason');
        }
        return refusal.peerId as string;
    });
    if (new Set(peerIds).size !== peerIds.length) {
        throw new TypeError('Persisted AL refused peers contain duplicates');
    }
}

function requirePersistedALReceiptMode(value: PersistedALValue | undefined, label: string): void {
    if (value !== 'hop' && value !== 'subtree' && value !== 'receiver' && value !== 'leader') {
        throw new TypeError(`Persisted AL ${label} is invalid`);
    }
}

export function decodeALOutboundRecipientScope(value: unknown): StateScope {
    const scope = decodeALAdmissionRecord(value, ['applicationId', 'workspaceId']);
    return {
        applicationId: decodeALAdmissionString(scope.applicationId),
        workspaceId: decodeALAdmissionString(scope.workspaceId)
    };
}

export function validateALOutboundRecipientScope(value: StateScope | null | undefined): readonly string[] {
    try {
        decodeALOutboundRecipientScope(value);
        return [];
    }
    catch {
        return ['Public WS unicast requires explicit application and workspace scope'];
    }
}

function decodeALOutboundCapturedAcknowledgement(value: PersistedALValue | undefined): void {
    const ack = decodeALAdmissionRecord(value, [
        'enabled',
        'timeoutMs',
        'maxAttempts',
        'expectedPeerIds',
        'nextHopPeerIds',
        'mode'
    ], ['expectedPeerIdsUpdate']);
    requirePersistedALBoolean(ack.enabled, 'captured acknowledgement tracking flag');
    requirePersistedALSafeInteger(ack.timeoutMs, 0, 'captured acknowledgement timeout');
    requirePersistedALSafeInteger(ack.maxAttempts, 0, 'captured acknowledgement attempts');
    if (!Array.isArray(ack.expectedPeerIds)) {
        throw new TypeError('Captured acknowledgement peers are missing');
    }
    requireOptionalPersistedALUniqueStringArray(ack.expectedPeerIds, 'captured acknowledgement peers');
    if (!Array.isArray(ack.nextHopPeerIds)) {
        throw new TypeError('Captured acknowledgement next hops are missing');
    }
    requireOptionalPersistedALUniqueStringArray(ack.nextHopPeerIds, 'captured acknowledgement next hops');
    if (
        ack.expectedPeerIdsUpdate !== undefined && ack.expectedPeerIdsUpdate !== 'merge' &&
        ack.expectedPeerIdsUpdate !== 'replace'
    ) {
        throw new TypeError('Captured acknowledgement peer update is invalid');
    }
    requirePersistedALReceiptMode(ack.mode, 'captured acknowledgement mode');
}
