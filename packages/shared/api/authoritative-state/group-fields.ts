import { requireOneOf } from '../exact-object-decoding.ts';
import { GROUP_ACTIVATION_CONDITIONS } from '../group-lifecycle/activation-status/compute-group-activation-condition.ts';
import {
    GROUP_ACTIVATION_STATUS_KEYS,
    GROUP_EVIDENCE_WATERMARK_KEYS
} from '../group-lifecycle/activation-status/group-activation-status.ts';
import { GROUP_LAYOUT_IDENTITY_KEYS, GROUP_LAYOUT_IDENTITY_STATES } from '../group-lifecycle/group-layout-identity.ts';
import {
    GROUP_ESTABLISHMENT_TRANSPORTS,
    GROUP_LIFECYCLE_STATES,
    GROUP_MEMBER_POLICY_KEYS,
    GROUP_TRANSPORT_STATES
} from '../group-lifecycle/group-lifecycle-policy.ts';
import { MAX_GROUP_CONCURRENT_EDGE_SETUPS } from '../group-lifecycle/to-normalized-group-lifecycle-policy.ts';
import {
    DEPARTED_GROUP_MEMBER_STATUSES,
    type GroupMember,
    type GroupRef,
    type GroupStateCausalRevision
} from '../group-types.ts';
import { validatedRoomEventFields } from '../room-events/room-event-binding.ts';
import { validatedRoomGuestFields } from '../room-guests/invitation.ts';
import { assertGroupMemberFields } from './assert-group-member-fields.ts';
import { assertAudit, nullableAudit } from './audit-fields.ts';
import {
    decodeArray,
    decodeRecord,
    exact,
    fail,
    nonEmptyString,
    nonNegativeInteger,
    nullablePositiveInteger,
    nullableString,
    positiveInteger,
    type WireObject,
    type WireValue
} from './wire-fields.ts';

const GROUP_KEYS = [
    'applicationId',
    'workspaceId',
    'groupId',
    'slug',
    'displayName',
    'description',
    'kind',
    'status',
    'joinMode',
    'maxMembers',
    'maxSessionsPerMember',
    'metadata',
    'activeMemberCount',
    'ownerPrincipalId',
    'snapshotVersion',
    'metadataVersion',
    'rosterVersion',
    'presenceVersion',
    'created',
    'updated',
    'archived',
    'deleted',
    'expiresAtEpochMs',
    'emptySinceEpochMs',
    'purgeAfterEpochMs',
    'lifecycleState',
    'formationEpoch',
    'formationAttemptCount',
    'lastFormationOutcome',
    'establishmentStartedAtEpochMs',
    'formationElectorate',
    'acceptedLayoutIdentity',
    'transportState',
    'memberPolicy',
    'activationStatus'
];

export function sameGroupRef(value: WireObject, ref: GroupRef, label: string): void {
    if (
        value.applicationId !== ref.applicationId ||
        value.workspaceId !== ref.workspaceId ||
        value.groupId !== ref.groupId
    ) {
        fail(`${label} scope is inconsistent`);
    }
}

export function causalRevision(
    value: WireValue,
    label: string
): GroupStateCausalRevision {
    const causal = decodeRecord(value, label);
    exact(causal, ['groupRevision', 'presenceRevision'], label);
    nonNegativeInteger(causal.groupRevision, `${label}.groupRevision`);
    nonNegativeInteger(causal.presenceRevision, `${label}.presenceRevision`);
    return {
        groupRevision: causal.groupRevision,
        presenceRevision: causal.presenceRevision
    };
}

export function decodeAuthoritativeGroupMember(value: unknown, ref: GroupRef, label: string): GroupMember {
    const member = decodeRecord(value, label);
    assertGroupMemberFields(member, label);
    sameGroupRef(member, ref, label);
    nullableAudit(member.joined, `${label}.joined`);
    assertAudit(member.updated, `${label}.updated`);
    for (const status of DEPARTED_GROUP_MEMBER_STATUSES) {
        nullableAudit(member[status], `${label}.${status}`);
    }
    return value as GroupMember;
}

export function decodeAuthoritativeGroup(
    value: WireValue,
    revision: GroupStateCausalRevision,
    label: 'GroupSnapshot.group' | 'GroupStateDeltaEnvelope.group'
) {
    const group = decodeRecord(value, label);
    exact(group, [...GROUP_KEYS, ...validatedRoomGuestFields(group), ...validatedRoomEventFields(group)], label);
    nullableString(group.slug, `${label}.slug`);
    nonEmptyString(group.displayName, `${label}.displayName`);
    nullableString(group.description, `${label}.description`);
    requireOneOf(group.kind, ['party', 'room', 'team', 'custom'], `${label}.kind`);
    requireOneOf(group.status, ['active', 'archived', 'deleted'], `${label}.status`);
    requireOneOf(group.joinMode, ['invite-only', 'code', 'open'], `${label}.joinMode`);
    nullablePositiveInteger(group.maxMembers, `${label}.maxMembers`);
    nullablePositiveInteger(group.maxSessionsPerMember, `${label}.maxSessionsPerMember`);
    const metadata = decodeRecord(group.metadata, `${label}.metadata`);
    nonNegativeInteger(group.activeMemberCount, `${label}.activeMemberCount`);
    nonEmptyString(group.ownerPrincipalId, `${label}.ownerPrincipalId`);
    for (const key of ['snapshotVersion', 'metadataVersion', 'rosterVersion'] as const) {
        positiveInteger(group[key], `${label}.${key}`);
    }
    nonNegativeInteger(group.presenceVersion, `${label}.presenceVersion`);
    const revisionLabel = label === 'GroupSnapshot.group' ? 'causalRevision' : 'resultingCausalRevision';
    if (group.snapshotVersion !== revision.groupRevision) {
        fail(`${label}.snapshotVersion differs from ${revisionLabel}.groupRevision`);
    }
    if (group.presenceVersion !== revision.presenceRevision) {
        fail(`${label}.presenceVersion differs from ${revisionLabel}.presenceRevision`);
    }
    assertAudit(group.created, `${label}.created`);
    assertAudit(group.updated, `${label}.updated`);
    nullableAudit(group.archived, `${label}.archived`);
    nullableAudit(group.deleted, `${label}.deleted`);
    assertGroupLifecycle(group, label);
    for (const key of ['expiresAtEpochMs', 'emptySinceEpochMs', 'purgeAfterEpochMs'] as const) {
        nullablePositiveInteger(group[key], `${label}.${key}`);
    }
    assertFormation(group, label);
    return { group, metadata, ownerPrincipalId: group.ownerPrincipalId };
}

function assertFormation(group: WireObject, label: string): void {
    requireOneOf(
        group.lifecycleState,
        GROUP_LIFECYCLE_STATES,
        `${label}.lifecycleState`
    );
    nonNegativeInteger(group.formationEpoch, `${label}.formationEpoch`);
    nonNegativeInteger(group.formationAttemptCount, `${label}.formationAttemptCount`);
    if (group.lastFormationOutcome !== null) {
        assertFormationOutcome(decodeRecord(group.lastFormationOutcome, `${label}.lastFormationOutcome`), label);
    }
    nullablePositiveInteger(
        group.establishmentStartedAtEpochMs,
        `${label}.establishmentStartedAtEpochMs`
    );
    const electorate = decodeArray(group.formationElectorate, `${label}.formationElectorate`);
    const electoratePrincipalIds = new Set(electorate);
    if (electoratePrincipalIds.size !== electorate.length) {
        fail(`${label}.formationElectorate must not repeat principal ids`);
    }
    for (const principalId of electorate) {
        if (typeof principalId !== 'string' || principalId.length === 0) {
            fail(`${label}.formationElectorate entries must be non-empty strings`);
        }
    }
    if (group.acceptedLayoutIdentity !== null) {
        assertGroupLayoutIdentity(
            decodeRecord(group.acceptedLayoutIdentity, `${label}.acceptedLayoutIdentity`),
            `${label}.acceptedLayoutIdentity`
        );
    }
    requireOneOf(group.transportState, GROUP_TRANSPORT_STATES, `${label}.transportState`);
    assertGroupMemberPolicy(decodeRecord(group.memberPolicy, `${label}.memberPolicy`), `${label}.memberPolicy`);
    if (group.activationStatus !== null) {
        validateGroupActivationStatusPayload(
            decodeRecord(group.activationStatus, `${label}.activationStatus`),
            `${label}.activationStatus`
        );
    }
}

function assertFormationOutcome(outcome: WireObject, label: string): void {
    exact(
        outcome,
        ['outcome', 'observedRate', 'atEpochMs', 'formationEpoch'],
        `${label}.lastFormationOutcome`
    );
    requireOneOf(
        outcome.outcome,
        ['activated', 'activated-degraded', 'below-floor'],
        `${label}.lastFormationOutcome.outcome`
    );
    if (
        typeof outcome.observedRate !== 'number' ||
        !Number.isFinite(outcome.observedRate) ||
        outcome.observedRate < 0 ||
        outcome.observedRate > 1
    ) {
        fail(`${label}.lastFormationOutcome.observedRate must be within [0, 1]`);
    }
    positiveInteger(outcome.atEpochMs, `${label}.lastFormationOutcome.atEpochMs`);
    nonNegativeInteger(outcome.formationEpoch, `${label}.lastFormationOutcome.formationEpoch`);
}

function assertGroupLayoutIdentity(identity: WireObject, label: string): void {
    exact(identity, GROUP_LAYOUT_IDENTITY_KEYS, label);
    for (const key of ['groupRevision', 'presenceRevision', 'version'] as const) {
        nonNegativeInteger(identity[key], `${label}.${key}`);
    }
    requireOneOf(identity.state, GROUP_LAYOUT_IDENTITY_STATES, `${label}.state`);
}

function assertGroupMemberPolicy(memberPolicy: WireObject, label: string): void {
    exact(memberPolicy, GROUP_MEMBER_POLICY_KEYS, label);
    positiveInteger(memberPolicy.maxConcurrentEdgeSetups, `${label}.maxConcurrentEdgeSetups`);
    if (memberPolicy.maxConcurrentEdgeSetups > MAX_GROUP_CONCURRENT_EDGE_SETUPS) {
        fail(`${label}.maxConcurrentEdgeSetups exceeds the policy bound`);
    }
    requireOneOf(memberPolicy.transports, GROUP_ESTABLISHMENT_TRANSPORTS, `${label}.transports`);
}

function assertGroupLifecycle(group: WireObject, label: string): void {
    if (group.status === 'active' && (group.archived !== null || group.deleted !== null)) {
        fail(`${label} lifecycle is invalid`);
    }
    if (group.status === 'archived' && (group.archived === null || group.deleted !== null)) {
        fail(`${label} lifecycle is invalid`);
    }
    if (group.status === 'deleted' && group.deleted === null) {
        fail(`${label} lifecycle is invalid`);
    }
}

/**
 * Shared with the delta validator: both wire surfaces carry the same nested
 * status and both fail the same way, so one check serves them.
 */
export function validateGroupActivationStatusPayload(
    status: WireObject,
    label: string
): void {
    exact(status, GROUP_ACTIVATION_STATUS_KEYS, label);
    requireOneOf(status.condition, GROUP_ACTIVATION_CONDITIONS, `${label}.condition`);
    const rate = status.coverageRate;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 1) {
        fail(`${label}.coverageRate must be a rate between 0 and 1`);
    }
    nonNegativeInteger(status.formationEpoch, `${label}.formationEpoch`);
    nonNegativeInteger(status.publishedAtEpochMs, `${label}.publishedAtEpochMs`);
    assertGroupLayoutIdentity(
        decodeRecord(status.coverageBasisLayoutIdentity, `${label}.coverageBasisLayoutIdentity`),
        `${label}.coverageBasisLayoutIdentity`
    );
    if (status.evidenceWatermark !== null) {
        const watermark = decodeRecord(status.evidenceWatermark, `${label}.evidenceWatermark`);
        exact(watermark, GROUP_EVIDENCE_WATERMARK_KEYS, `${label}.evidenceWatermark`);
        for (const key of GROUP_EVIDENCE_WATERMARK_KEYS) {
            nonNegativeInteger(watermark[key], `${label}.evidenceWatermark.${key}`);
        }
    }
}
