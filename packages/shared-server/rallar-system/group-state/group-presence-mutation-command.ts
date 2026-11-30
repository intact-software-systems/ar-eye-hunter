import { decodeGroupPresencePublicationKey } from '@shared/api/group-presence/decode-group-presence-publication-key.ts';
import type { GroupPresencePublicationKey, GroupPresenceSession } from '@shared/api/group-types.ts';
import { formatRallarValidation } from '@shared/api/rallar-validation.ts';
import type {
    ConnectGroupPresenceSessionRequest,
    DisconnectGroupPresenceSessionRequest,
    HeartbeatGroupPresenceSessionRequest
} from '@shared/api/state-types.ts';
import { serializeCanonicalJson } from '@shared/encoding/canonical-json.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';

import { toGroupMutationActorInput, toGroupMutationIdentity } from './group-mutation-command.ts';
import type { GroupMutationDescriptor } from './group-state-service-contracts.ts';
import type { GroupMutationCommand } from './mutation/group-mutation-contracts.ts';

type GroupPresenceMutationRequest =
    | ConnectGroupPresenceSessionRequest
    | DisconnectGroupPresenceSessionRequest
    | HeartbeatGroupPresenceSessionRequest;

export function toPresenceMutationCommand(
    descriptor: GroupMutationDescriptor,
    randomId: () => string
): GroupMutationCommand {
    const sessionId = requireSessionId(descriptor);
    switch (descriptor.operation) {
        case 'connectPresence':
            return toConnectPresenceCommand(descriptor, sessionId, randomId);
        case 'heartbeatPresence':
            return toHeartbeatPresenceCommand(descriptor, sessionId, randomId);
        case 'drainPresence':
            return toDrainPresenceCommand(descriptor, sessionId, randomId);
        case 'disconnectPresence':
            return toDisconnectPresenceCommand(descriptor, sessionId, randomId);
        default:
            throw new TypeError(`Unsupported presence group mutation: ${descriptor.operation}`);
    }
}

function requireSessionId(descriptor: GroupMutationDescriptor): string {
    if (!descriptor.sessionId) {
        throw new NonRetryableException('Group mutation session is required');
    }
    return descriptor.sessionId;
}

function toConnectPresenceCommand(
    descriptor: GroupMutationDescriptor,
    sessionId: string,
    randomId: () => string
): GroupMutationCommand {
    const request = readGroupPresenceMutationRequest(descriptor);
    if (typeof request.principalId !== 'string' || request.principalId.length === 0) {
        throw new NonRetryableException('Group presence principal id is required');
    }
    if (
        !('connectionGenerationId' in request) || typeof request.connectionGenerationId !== 'string' ||
        request.connectionGenerationId.length === 0
    ) {
        throw new NonRetryableException('Group presence connection generation id is required');
    }
    return {
        operation: 'connectPresence',
        aggregateRef: { ...descriptor.scope, groupId: descriptor.groupId },
        sessionId,
        ...toGroupMutationIdentity(request.requestId, randomId),
        input: {
            principalId: request.principalId,
            generationId: request.generationId,
            connectionGenerationId: request.connectionGenerationId,
            publicationKey: requirePublicationKey(request),
            connectedAtEpochMs: 'connectedAtEpochMs' in request
                ? (request.connectedAtEpochMs ?? null)
                : null,
            lastHeartbeatAtEpochMs: request.lastHeartbeatAtEpochMs ?? null,
            expiresAtEpochMs: request.expiresAtEpochMs ?? null,
            ...toGroupMutationActorInput(request),
            actorPrincipalId: request.actorPrincipalId ?? request.principalId
        }
    };
}

function toHeartbeatPresenceCommand(
    descriptor: GroupMutationDescriptor,
    sessionId: string,
    randomId: () => string
): GroupMutationCommand {
    const request = readGroupPresenceMutationRequest(descriptor);
    return {
        operation: 'heartbeatPresence',
        aggregateRef: { ...descriptor.scope, groupId: descriptor.groupId },
        sessionId,
        ...toGroupMutationIdentity(request.requestId, randomId),
        input: {
            principalId: request.principalId ?? null,
            generationId: request.generationId,
            publicationKey: requirePublicationKey(request),
            lastHeartbeatAtEpochMs: request.lastHeartbeatAtEpochMs ?? null,
            expiresAtEpochMs: request.expiresAtEpochMs ?? null,
            ...toGroupMutationActorInput(request)
        }
    };
}

function toDrainPresenceCommand(
    descriptor: Extract<GroupMutationDescriptor, { readonly operation: 'drainPresence'; }>,
    sessionId: string,
    randomId: () => string
): GroupMutationCommand {
    const { request } = descriptor;
    requireGenerationId(request.generationId);
    return {
        operation: 'drainPresence',
        aggregateRef: { ...descriptor.scope, groupId: descriptor.groupId },
        sessionId,
        ...toGroupMutationIdentity(request.requestId, randomId),
        input: {
            principalId: request.principalId ?? null,
            generationId: request.generationId,
            ...toGroupMutationActorInput(request)
        }
    };
}

function requirePublicationKey(request: GroupPresenceMutationRequest): GroupPresencePublicationKey | null {
    return decodeGroupPresencePublicationKey('publicationKey' in request ? request.publicationKey : undefined).fold(
        (issues) => {
            throw new NonRetryableException(
                `Group presence publication key is invalid: ${formatRallarValidation(issues)}`
            );
        },
        (publicationKey) => publicationKey
    );
}

function toDisconnectPresenceCommand(
    descriptor: GroupMutationDescriptor,
    sessionId: string,
    randomId: () => string
): GroupMutationCommand {
    const request = readGroupPresenceMutationRequest(descriptor);
    return {
        operation: 'disconnectPresence',
        aggregateRef: { ...descriptor.scope, groupId: descriptor.groupId },
        sessionId,
        ...toGroupMutationIdentity(request.requestId, randomId),
        input: {
            principalId: request.principalId ?? null,
            generationId: request.generationId,
            generationVersion: null,
            observedExpiresAtEpochMs: null,
            disconnectedAtEpochMs: 'disconnectedAtEpochMs' in request
                ? (request.disconnectedAtEpochMs ?? null)
                : null,
            lastHeartbeatAtEpochMs: request.lastHeartbeatAtEpochMs ?? null,
            expiresAtEpochMs: request.expiresAtEpochMs ?? null,
            ...toGroupMutationActorInput(request)
        }
    };
}

export function toExpiryCommand(
    session: GroupPresenceSession,
    atEpochMs: number
): GroupMutationCommand {
    const semanticCommand = {
        operation: 'disconnectPresence',
        aggregateRef: {
            applicationId: session.applicationId,
            workspaceId: session.workspaceId,
            groupId: session.groupId
        },
        sessionId: session.sessionId,
        input: {
            principalId: session.principalId,
            generationId: session.generationId,
            generationVersion: session.generationVersion,
            observedExpiresAtEpochMs: session.expiresAtEpochMs,
            disconnectedAtEpochMs: atEpochMs,
            lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs,
            expiresAtEpochMs: session.expiresAtEpochMs,
            actorPrincipalId: null,
            actorSessionId: null,
            reason: 'expired'
        }
    } as const;
    const commandId = groupStateMaintenanceRequestId('expiry', semanticCommand);
    return { ...semanticCommand, commandId, requestId: commandId };
}

export function toSessionCleanupCommand(
    session: GroupPresenceSession,
    disconnectedAtEpochMs: number,
    reason: string
): GroupMutationCommand {
    const semanticCommand = {
        operation: 'disconnectPresence',
        aggregateRef: {
            applicationId: session.applicationId,
            workspaceId: session.workspaceId,
            groupId: session.groupId
        },
        sessionId: session.sessionId,
        input: {
            principalId: session.principalId,
            generationId: session.generationId,
            generationVersion: session.generationVersion,
            observedExpiresAtEpochMs: session.expiresAtEpochMs,
            disconnectedAtEpochMs,
            lastHeartbeatAtEpochMs: null,
            expiresAtEpochMs: null,
            actorPrincipalId: null,
            actorSessionId: null,
            reason
        }
    } as const;
    const commandId = groupStateMaintenanceRequestId('session-cleanup', semanticCommand);
    return { ...semanticCommand, commandId, requestId: commandId };
}

export type GroupMaintenanceSemanticCommand = Pick<
    Extract<GroupMutationCommand, { operation: 'disconnectPresence'; }>,
    'operation' | 'aggregateRef' | 'sessionId' | 'input'
>;

export function groupStateMaintenanceRequestId(
    authority: 'expiry' | 'session-cleanup',
    semanticCommand: GroupMaintenanceSemanticCommand
): string {
    const domain = authority === 'expiry' ? 'expire-group-presence' : 'cleanup-group-presence-session';
    return `${domain}:v1:${serializeCanonicalJson(semanticCommand)}`;
}

function readGroupPresenceMutationRequest(
    descriptor: GroupMutationDescriptor
): GroupPresenceMutationRequest {
    const request = descriptor.request;
    if (!('generationId' in request)) {
        throw new NonRetryableException('Group presence generation id is required');
    }
    requireGenerationId(request.generationId);
    return request;
}

function requireGenerationId(generationId: unknown): void {
    if (typeof generationId !== 'string' || generationId.length === 0) {
        throw new NonRetryableException('Group presence generation id is required');
    }
}
