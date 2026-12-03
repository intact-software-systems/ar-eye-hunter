import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { JsonWireObject, JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { GroupMutationAuthorizationError } from '../group-mutation-authority.ts';
import type {
    GroupMutationAuthorityProof,
    GroupMutationDescriptor,
    GroupMutationIngress
} from '../group-state-service-contracts.ts';
import { requireNonNegativeSafeInteger } from '../group-state-validation-primitives.ts';
import { assertGroupMutationCommand } from '../mutation/command-validation/assert-group-mutation-command.ts';
import { assertGroupMutationRequest } from '../mutation/command-validation/group-mutation-request-validation.ts';
import type { GroupMutationCommand, GroupMutationIngressFacts } from '../mutation/group-mutation-contracts.ts';
import { assertGroupMutationIngressFacts } from '../mutation/state-validation/assert-group-mutation-facts.ts';

const INGRESS_KEYS = [
    'authorityProof',
    'descriptor',
    'command',
    'facts',
    'causalToken',
    'queueResourceId'
] as const;

/** A queued group command carries the ingress its enqueue captured: the route's or the server's. */
export function decodeGroupStateInboxAuthority(
    value: JsonWireValue | undefined
): GroupMutationIngress {
    const authority = requireJsonWireObject(value, 'Group AppInbox authority');
    if (!hasExactKeys(authority, INGRESS_KEYS)) {
        throw malformedAuthority('group mutation ingress');
    }
    return decodeGroupMutationIngress(authority);
}

function decodeGroupMutationIngress(value: JsonWireObject): GroupMutationIngress {
    try {
        const authorityProof = decodeNullableGroupMutationAuthorityProof(value.authorityProof);
        const descriptor = decodeNullableGroupMutationDescriptor(value.descriptor);
        if ((authorityProof === null) !== (descriptor === null)) {
            throw new TypeError('Ingress authority proof and descriptor must both be present');
        }
        assertGroupMutationCommand(value.command);
        const facts = decodeGroupMutationIngressFacts(value.facts);
        assertIngressAuthorityFacts(authorityProof, facts);
        requireString(value.causalToken, 'Group mutation ingress causal token');
        requireString(value.queueResourceId, 'Group mutation ingress queue resource id');
        return {
            authorityProof,
            descriptor,
            command: value.command,
            facts,
            causalToken: value.causalToken,
            queueResourceId: value.queueResourceId
        };
    }
    catch {
        throw malformedAuthority('group mutation ingress');
    }
}

function decodeNullableGroupMutationAuthorityProof(
    value: JsonWireValue | undefined
): GroupMutationAuthorityProof | null {
    return value === null ? null : decodeGroupMutationAuthorityProof(value);
}

export function decodeGroupMutationAuthorityProof(
    value: unknown
): GroupMutationAuthorityProof {
    const proof = requireRecord(value, 'Group mutation authority proof');
    requireExactKeys(
        proof,
        [
            'version',
            'principalId',
            'sessionId',
            'sessionIssuedAtEpochMs',
            'sessionExpiresAtEpochMs',
            'commandMac'
        ],
        'Group mutation authority proof'
    );
    if (proof.version !== 1) {
        throw new TypeError('Group mutation authority proof version is invalid');
    }
    requireString(proof.principalId, 'Group mutation authority principal id');
    requireString(proof.sessionId, 'Group mutation authority session id');
    requireNonNegativeSafeInteger(
        proof.sessionIssuedAtEpochMs,
        'Group mutation authority issued timestamp'
    );
    requireNonNegativeSafeInteger(
        proof.sessionExpiresAtEpochMs,
        'Group mutation authority expiry timestamp'
    );
    if (proof.sessionExpiresAtEpochMs <= proof.sessionIssuedAtEpochMs) {
        throw new TypeError('Group mutation authority expiry must follow issuance');
    }
    requireString(proof.commandMac, 'Group mutation authority command MAC');
    if (!/^[0-9a-f]{64}$/.test(proof.commandMac)) {
        throw new TypeError('Group mutation authority command MAC is invalid');
    }
    return {
        version: 1,
        principalId: proof.principalId,
        sessionId: proof.sessionId,
        sessionIssuedAtEpochMs: proof.sessionIssuedAtEpochMs,
        sessionExpiresAtEpochMs: proof.sessionExpiresAtEpochMs,
        commandMac: proof.commandMac
    };
}

function decodeNullableGroupMutationDescriptor(
    value: JsonWireValue | undefined
): GroupMutationDescriptor | null {
    return value === null ? null : decodeGroupMutationDescriptor(value);
}

export function decodeGroupMutationDescriptor(
    value: JsonWireValue | undefined
): GroupMutationDescriptor {
    const descriptor = requireJsonWireObject(value, 'Group mutation descriptor');
    requireExactKeys(
        descriptor,
        ['operation', 'scope', 'groupId', 'targetPrincipalId', 'sessionId', 'request'],
        'Group mutation descriptor'
    );
    const operation = decodeGroupMutationOperation(descriptor.operation);
    const scope = requireJsonWireObject(descriptor.scope, 'Group mutation descriptor scope');
    requireExactKeys(
        scope,
        ['applicationId', 'workspaceId'],
        'Group mutation descriptor scope'
    );
    requireString(scope.applicationId, 'Group mutation descriptor application id');
    requireString(scope.workspaceId, 'Group mutation descriptor workspace id');
    requireString(descriptor.groupId, 'Group mutation descriptor group id');
    const targetPrincipalId = decodeNullableString(
        descriptor.targetPrincipalId,
        'Group mutation descriptor target principal id'
    );
    const sessionId = decodeNullableString(
        descriptor.sessionId,
        'Group mutation descriptor session id'
    );
    assertGroupMutationRequest(operation, descriptor.request);
    return {
        operation,
        scope: {
            applicationId: scope.applicationId,
            workspaceId: scope.workspaceId
        },
        groupId: descriptor.groupId,
        targetPrincipalId,
        sessionId,
        request: descriptor.request
    } as GroupMutationDescriptor;
}

function decodeGroupMutationIngressFacts(
    value: JsonWireValue | undefined
): GroupMutationIngressFacts {
    const facts = requireJsonWireObject(value, 'Group mutation ingress facts');
    requireExactKeys(
        facts,
        [
            'nowEpochMs',
            'expireAtEpochMs',
            'serviceId',
            'eventId',
            'commandHash',
            'resolvedJoinCode',
            'joinCodeVerifier',
            'internalAuthority',
            'capacity',
            'authenticatedAuthority',
            ...(Object.hasOwn(facts, 'sessionOfferWindows') ? ['sessionOfferWindows'] : [])
        ],
        'Group mutation ingress facts'
    );
    const decodedFacts: GroupMutationIngressFacts = facts as JsonWireObject & GroupMutationIngressFacts;
    assertGroupMutationIngressFacts(decodedFacts);
    return {
        nowEpochMs: decodedFacts.nowEpochMs,
        expireAtEpochMs: decodedFacts.expireAtEpochMs,
        serviceId: decodedFacts.serviceId,
        eventId: decodedFacts.eventId,
        commandHash: decodedFacts.commandHash,
        resolvedJoinCode: decodedFacts.resolvedJoinCode,
        joinCodeVerifier: decodedFacts.joinCodeVerifier,
        internalAuthority: decodedFacts.internalAuthority,
        ...(decodedFacts.sessionOfferWindows && { sessionOfferWindows: decodedFacts.sessionOfferWindows }),
        capacity: decodedFacts.capacity,
        authenticatedAuthority: decodedFacts.authenticatedAuthority
    };
}

function decodeGroupMutationOperation(
    value: JsonWireValue | undefined
): GroupMutationCommand['operation'] {
    switch (value) {
        case 'createGroup':
        case 'updateGroup':
        case 'appointDirector':
        case 'planGroupLayout':
        case 'connectGroup':
        case 'startGroupFormation':
        case 'resetGroupFormation':
        case 'pauseGroupTransport':
        case 'resumeGroupTransport':
        case 'activateGroup':
        case 'reconfigureGroup':
        case 'failGroupFormation':
        case 'applyPlannedLayout':
        case 'settleTimeline':
        case 'updateGroupActivationStatus':
        case 'joinGroup':
        case 'acceptGroupInvite':
        case 'createGroupInvite':
        case 'revokeGroupInvite':
        case 'grantGroupAdmission':
        case 'declineGroupAdmission':
        case 'changeGroupSession':
        case 'rotateGroupJoinCode':
        case 'removeGroupMember':
        case 'banGroupMember':
        case 'unbanGroupMember':
        case 'setGroupMemberRole':
        case 'grantGroupPublication':
        case 'revokeGroupPublication':
        case 'transferGroupOwnership':
        case 'upsertMember':
        case 'connectPresence':
        case 'heartbeatPresence':
        case 'drainPresence':
        case 'disconnectPresence':
        case 'subscribeGroupTopic':
        case 'unsubscribeGroupTopic':
            return value;
        default:
            throw new TypeError('Group mutation descriptor operation is invalid');
    }
}

function assertIngressAuthorityFacts(
    authorityProof: GroupMutationAuthorityProof | null,
    facts: GroupMutationIngressFacts
): void {
    if (authorityProof === null) {
        if (facts.internalAuthority === 'none' || facts.authenticatedAuthority !== null) {
            throw new TypeError('Internal group mutation ingress authority facts are invalid');
        }
        return;
    }
    if (
        facts.internalAuthority !== 'none' ||
        facts.authenticatedAuthority?.principalId !== authorityProof.principalId ||
        facts.authenticatedAuthority.sessionId !== authorityProof.sessionId
    ) {
        throw new TypeError('Authenticated group mutation ingress authority facts are invalid');
    }
}

function decodeNullableString(
    value: JsonWireValue | undefined,
    label: string
): string | null {
    if (value === null) {
        return null;
    }
    requireString(value, label);
    return value;
}

function requireJsonWireObject(
    value: JsonWireValue | undefined,
    label: string
): JsonWireObject {
    if (
        value === null || value === undefined || typeof value !== 'object' ||
        isJsonWireArray(value)
    ) {
        throw new TypeError(`${label} must be an exact object`);
    }
    return value;
}

function isJsonWireArray(value: JsonWireValue): value is readonly JsonWireValue[] {
    return Array.isArray(value);
}

function hasExactKeys(value: JsonWireObject, keys: readonly string[]): boolean {
    return Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function malformedAuthority(label: string): GroupMutationAuthorizationError {
    return new GroupMutationAuthorizationError(`App inbox ${label} is malformed.`);
}
