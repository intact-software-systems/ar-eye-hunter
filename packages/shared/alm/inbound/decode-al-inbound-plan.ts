import { assertPersistedALQos } from '../../al-contracts/al-message-persistence/assert-persisted-al-qos.ts';
import {
    requireOptionalPersistedALNonEmptyString,
    requireOptionalPersistedALSafeInteger,
    requireOptionalPersistedALStringArray,
    requirePersistedALFields,
    requirePersistedALNonEmptyString,
    requirePersistedALRecord,
    type PersistedALRecord,
    type PersistedALValue
} from '../../al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import {
    AL_MESSAGE_DROP_REASON_CODES,
    type ALInboundNackPlanReason,
    type ALMessageHandlingPlan
} from '../../al-contracts/al-policy.ts';
import type { ALOrderingObservationStatus } from '../../al-contracts/al-runtime.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionSeqRanges
} from '../al-admission-value-validation.ts';

/** Each NACK reason a stored plan may name, keyed by itself: a reason the plan's type gains or loses fails to compile here. */
const NACK_PLAN_REASONS: { readonly [TReason in ALInboundNackPlanReason]: TReason; } = {
    'resync-required': 'resync-required',
    gap: 'gap',
    expired: 'expired',
    overloaded: 'overloaded',
    'held-by-other': 'held-by-other',
    'not-yet-in-sync': 'not-yet-in-sync',
    'membership-fenced': 'membership-fenced',
    unauthorized: 'unauthorized',
    'not-subscribed': 'not-subscribed',
    'before-entry': 'before-entry'
};

export const AL_INBOUND_NACK_PLAN_REASONS: readonly ALInboundNackPlanReason[] = Object.values(NACK_PLAN_REASONS);

const PLAN_FIELDS = [
    'requested',
    'effective',
    'notes',
    'unmetRequirements',
    'dedupKey',
    'localDelivery',
    'forwarding',
    'ack',
    'nack',
    'repair',
    'supersedence',
    'congestion',
    'ownership',
    'orderingRuntime'
] as const;

/** Keyed by every status, so a new one fails to compile here until a stored plan may carry it. */
const ORDERING_OBSERVATION_STATUSES: Readonly<Record<ALOrderingObservationStatus, true>> = {
    untracked: true,
    'in-order': true,
    gap: true,
    duplicate: true,
    stale: true,
    'resync-required': true,
    entered: true,
    omitted: true,
    witnessed: true
};

const EFFECTIVE_OPTION_FIELDS: Readonly<Record<string, readonly string[]>> = {
    delivery: [],
    forwarding: [],
    repair: ['maxRepairs'],
    ack: ['timeoutMs'],
    expiry: [],
    retry: ['maxAttempts'],
    dedup: ['windowMs'],
    supersedence: [],
    fanout: [],
    congestion: ['priority'],
    durability: [],
    ownership: []
};

/**
 * A build before D1388 stored a default `semanticKey` with every plan. Remove this once no such build runs and the rows
 * it wrote are gone: a waiting row lives to its message's deadline, or 60 minutes when it names none.
 */
const FORMER_DEDUP_OPTIONS = ['semanticKey'];

export function decodeALInboundPlan(value: unknown): ALMessageHandlingPlan {
    const plan = decodeALAdmissionRecord(value, PLAN_FIELDS, ['dropReason', 'dropReasonCode']);
    assertPersistedALQos(plan.requested, FORMER_DEDUP_OPTIONS);
    assertEffectivePolicy(plan.effective);
    assertNormalizationNotes(plan.notes);
    requireStringArray(plan.unmetRequirements, 'unmet requirements');
    requirePersistedALNonEmptyString(plan.dedupKey, 'dedup key');
    requireOptionalPersistedALNonEmptyString(plan.dropReason, 'drop reason');
    requireOptionalDropReasonCode(plan.dropReasonCode);
    assertDeliveryAndForwarding(plan);
    assertControlPlan(plan);
    assertSupersedencePlan(plan.supersedence);
    assertCongestionPlan(plan.congestion);
    assertOwnershipPlan(plan.ownership);
    assertOrderingObservation(plan.orderingRuntime);
    return value as ALMessageHandlingPlan;
}

function requireOptionalDropReasonCode(value: PersistedALValue | undefined): void {
    if (value === undefined) {
        return;
    }
    requirePersistedALNonEmptyString(value, 'drop reason code');
    if (!AL_MESSAGE_DROP_REASON_CODES.some((code) => code === value)) {
        throw new TypeError('Persisted AL drop reason code is invalid');
    }
}

function assertEffectivePolicy(value: PersistedALValue): void {
    assertPersistedALQos(value, FORMER_DEDUP_OPTIONS);
    const effective = requirePersistedALRecord(value, 'effective policy');
    const aspects = Object.keys(EFFECTIVE_OPTION_FIELDS);
    requirePersistedALFields(effective, aspects, aspects);
    for (const [aspect, requiredOptions] of Object.entries(EFFECTIVE_OPTION_FIELDS)) {
        const algorithm = requirePersistedALRecord(effective[aspect], `effective ${aspect}`);
        requirePersistedALFields(algorithm, ['algo', 'opts'], ['algo', 'opts']);
        const options = requirePersistedALRecord(algorithm.opts, `effective ${aspect} options`);
        for (const field of requiredOptions) {
            if (options[field] === undefined) {
                throw new TypeError(`Persisted effective ${aspect} is missing ${field}`);
            }
        }
    }
}

function assertNormalizationNotes(value: PersistedALValue): void {
    decodeALAdmissionArray(value, (candidate) => {
        const note = decodeALAdmissionRecord(candidate, ['aspect', 'kind', 'reason'], ['requested', 'effective']);
        requireVariant(note.aspect, Object.keys(EFFECTIVE_OPTION_FIELDS), 'normalization aspect');
        requireVariant(note.kind, ['defaulted', 'downgraded', 'upgraded', 'clamped'], 'normalization kind');
        requirePersistedALNonEmptyString(note.reason, 'normalization reason');
        requireOptionalPersistedALNonEmptyString(note.requested, 'requested algorithm');
        requireOptionalPersistedALNonEmptyString(note.effective, 'effective algorithm');
    });
}

function assertDeliveryAndForwarding(plan: PersistedALRecord): void {
    const local = requirePersistedALRecord(plan.localDelivery, 'local delivery');
    requirePersistedALFields(local, ['enabled', 'persist', 'deferred', 'reason'], ['enabled', 'persist', 'deferred']);
    requireBooleans(local, ['enabled', 'persist', 'deferred']);
    requireOptionalPersistedALNonEmptyString(local.reason, 'local delivery reason');
    const forwarding = requirePersistedALRecord(plan.forwarding, 'forwarding plan');
    requirePersistedALFields(forwarding, ['enabled', 'nextHopPeerIds', 'persist'], [
        'enabled',
        'nextHopPeerIds',
        'persist'
    ]);
    requireBooleans(forwarding, ['enabled', 'persist']);
    requireStringArray(forwarding.nextHopPeerIds, 'next hop peers');
}

function assertControlPlan(plan: PersistedALRecord): void {
    const ack = requirePersistedALRecord(plan.ack, 'ack plan');
    requirePersistedALFields(ack, ['enabled', 'algo', 'toPeerId', 'deferred'], ['enabled', 'algo', 'deferred']);
    requireBooleans(ack, ['enabled', 'deferred']);
    requireVariant(ack.algo, ['none', 'hop', 'subtree', 'receiver', 'leader'], 'ack algorithm');
    requireOptionalPersistedALNonEmptyString(ack.toPeerId, 'ack peer');
    const nack = requirePersistedALRecord(plan.nack, 'nack plan');
    requirePersistedALFields(nack, ['enabled', 'toPeerId', 'reason', 'missingRanges'], ['enabled', 'missingRanges']);
    requireBooleans(nack, ['enabled']);
    requireOptionalPersistedALNonEmptyString(nack.toPeerId, 'nack peer');
    if (nack.reason !== undefined) {
        requireVariant(nack.reason, AL_INBOUND_NACK_PLAN_REASONS, 'nack reason');
    }
    decodeALAdmissionSeqRanges(nack.missingRanges);
    const repair = requirePersistedALRecord(plan.repair, 'repair plan');
    requirePersistedALFields(repair, ['enabled', 'algo', 'reason'], ['enabled', 'algo']);
    requireBooleans(repair, ['enabled']);
    requireVariant(repair.algo, ['none', 'retransmit'], 'repair algorithm');
    requireOptionalPersistedALNonEmptyString(repair.reason, 'repair reason');
}

function assertSupersedencePlan(value: PersistedALValue): void {
    const supersedence = requirePersistedALRecord(value, 'supersedence plan');
    requirePersistedALFields(supersedence, ['enabled', 'algo', 'key', 'replacesMsgId', 'status', 'latestMsgId'], [
        'enabled',
        'algo',
        'status'
    ]);
    requireBooleans(supersedence, ['enabled']);
    requireVariant(supersedence.algo, ['none', 'latest-wins'], 'supersedence algorithm');
    requireVariant(
        supersedence.status,
        ['untracked', 'current', 'superseded', 'replaces-current'],
        'supersedence status'
    );
    for (const field of ['key', 'replacesMsgId', 'latestMsgId']) {
        requireOptionalPersistedALNonEmptyString(supersedence[field], `supersedence ${field}`);
    }
}

function assertCongestionPlan(value: PersistedALValue): void {
    const congestion = requirePersistedALRecord(value, 'congestion plan');
    requirePersistedALFields(
        congestion,
        ['overloaded', 'action', 'priority', 'cause'],
        ['overloaded', 'action', 'priority']
    );
    requireBooleans(congestion, ['overloaded']);
    requireVariant(congestion.action, ['none', 'drop-low', 'defer', 'reject'], 'congestion action');
    if (typeof congestion.priority !== 'number' || !Number.isFinite(congestion.priority)) {
        throw new TypeError('Persisted congestion priority is invalid');
    }
    if (congestion.cause !== undefined) {
        requireVariant(congestion.cause, ['overloaded', 'backpressured'], 'congestion cause');
    }
}

function assertOwnershipPlan(value: PersistedALValue): void {
    const ownership = requirePersistedALRecord(value, 'ownership plan');
    requirePersistedALFields(ownership, ['algo', 'exclusive'], ['algo', 'exclusive']);
    requireVariant(ownership.algo, ['shared', 'exclusive'], 'ownership algorithm');
    requireBooleans(ownership, ['exclusive']);
}

function assertOrderingObservation(value: PersistedALValue): void {
    const ordering = requirePersistedALRecord(value, 'ordering observation');
    requirePersistedALFields(ordering, [
        'status',
        'trackKey',
        'seq',
        'expectedSeq',
        'lastContiguousSeq',
        'missingRanges',
        'releasableSeqs',
        'priorSeq'
    ], ['status', 'missingRanges', 'releasableSeqs']);
    requireVariant(ordering.status, Object.keys(ORDERING_OBSERVATION_STATUSES), 'ordering status');
    requireOptionalPersistedALNonEmptyString(ordering.trackKey, 'ordering track key');
    requireOptionalPersistedALSafeInteger(ordering.seq, 0, 'ordering sequence');
    requireOptionalPersistedALSafeInteger(ordering.expectedSeq, 0, 'ordering expected sequence');
    requireOptionalPersistedALSafeInteger(ordering.lastContiguousSeq, -1, 'ordering contiguous sequence');
    requireOptionalPersistedALSafeInteger(ordering.priorSeq, 0, 'ordering prior sequence');
    decodeALAdmissionSeqRanges(ordering.missingRanges);
    decodeALAdmissionArray(ordering.releasableSeqs, decodeALAdmissionNumber);
}

function requireStringArray(value: PersistedALValue, label: string): void {
    if (value === undefined) {
        throw new TypeError(`Persisted ${label} is missing`);
    }
    requireOptionalPersistedALStringArray(value, label);
}

function requireBooleans(record: PersistedALRecord, fields: readonly string[]): void {
    for (const field of fields) {
        if (typeof record[field] !== 'boolean') {
            throw new TypeError(`Persisted ${field} must be a boolean`);
        }
    }
}

function requireVariant(value: PersistedALValue, variants: readonly string[], label: string): void {
    if (typeof value !== 'string' || !variants.includes(value)) {
        throw new TypeError(`Persisted ${label} is invalid`);
    }
}
