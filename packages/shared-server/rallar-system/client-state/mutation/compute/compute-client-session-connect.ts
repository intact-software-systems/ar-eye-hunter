import type { ClientInstance, ClientPrincipal, ClientSession } from '@shared/api/client-types.ts';

import { isPresenceTimestampWithinSkew } from '../../../presence/presence-lease.ts';
import { rejectClientMutation } from '../../validation/client-mutation-rejection.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationRead
} from '../client-mutation-contracts.ts';
import { computeClientMutationNoOp, computeClientMutationResult } from './compute-client-mutation-result.ts';
import {
    bumpClientPrincipal,
    toClientAudit,
    toClientChildCandidate,
    toDefaultClientPrincipal
} from './compute-client-mutation-state.ts';
import { computeClientSessionGenerationVersion } from './compute-client-session-generation-version.ts';

type ConnectCommand = Extract<ClientMutationCommand, { operation: 'connectSession' | 'connectAuthorisedWsSession'; }>;

export function computeClientSessionConnect(
    input: Readonly<{ command: ConnectCommand; read: ClientMutationRead; }>
): ClientMutationComputed {
    const { command, read } = input;
    const existing = read.session?.value;
    if (existing?.generationId === command.input.generationId) {
        return computeClientMutationNoOp({ command, read });
    }
    const generationVersion = computeClientSessionGenerationVersion({
        sessionGenerationVersion: existing?.generationVersion ?? null,
        guardGenerationVersion: read.guardGenerationVersion
    });
    if (existing && !canReplaceClientSessionGeneration(command, existing, generationVersion)) {
        return computeClientMutationNoOp({ command, read, persistIdempotency: false });
    }
    const principal = read.principal?.value ?? toDefaultClientPrincipal(command);
    const instance = read.instance?.value ?? toDefaultClientInstance(command, principal);
    const session = toActiveClientSession(command, principal, generationVersion);
    const nextPrincipal = read.principal
        ? bumpClientPrincipal({
            principal,
            mutationInput: command.input,
            facts: command.facts,
            requestId: command.requestId,
            domain: 'presence',
            lastSeenAtEpochMs: session.lastHeartbeatAtEpochMs
        })
        : principal;
    return computeClientMutationResult({
        command,
        read,
        principal: nextPrincipal,
        instance: read.instance ? { operation: 'none' } : { operation: 'insert', value: instance },
        session: toClientChildCandidate(read.session, session, read.expiredSessionEntry),
        eventType: 'session-connected',
        clientInstanceId: command.clientInstanceId,
        sessionId: command.sessionId
    });
}

function canReplaceClientSessionGeneration(
    command: ConnectCommand,
    existing: ClientSession,
    generationVersion: number
): boolean {
    // An HTTP connect without an ordered generation-start fact may
    // create an absent session, but it cannot replace a distinct generation.
    if (command.input.connectedAtEpochMs === null) {
        return false;
    }
    return generationVersion > existing.generationVersion;
}

function toDefaultClientInstance(
    command: ConnectCommand,
    principal: ClientPrincipal
): ClientInstance {
    const audit = toClientAudit(command);
    return {
        applicationId: principal.applicationId,
        workspaceId: principal.workspaceId,
        principalId: principal.principalId,
        clientInstanceId: command.clientInstanceId,
        status: 'active',
        platform: command.input.instancePlatform ??
            (command.operation === 'connectAuthorisedWsSession' ? 'web' : 'unknown'),
        deviceLabel: null,
        appVersion: null,
        userAgent: command.input.instanceUserAgent,
        capabilities: command.input.instanceCapabilities ??
            (command.input.transport ? [command.input.transport] : []),
        registered: audit,
        updated: audit,
        revoked: null
    };
}

function toActiveClientSession(
    command: ConnectCommand,
    principal: ClientPrincipal,
    generationVersion: number
): ClientSession {
    const nowEpochMs = command.facts.nowEpochMs;
    const connectedAt = command.input.connectedAtEpochMs ?? nowEpochMs;
    if (!isPresenceTimestampWithinSkew(connectedAt, nowEpochMs)) {
        rejectClientMutation('Client session connectedAtEpochMs is too far in the future.');
    }
    const heartbeatAt = command.input.lastHeartbeatAtEpochMs ?? connectedAt;
    if (!isPresenceTimestampWithinSkew(heartbeatAt, nowEpochMs)) {
        rejectClientMutation('Client session lastHeartbeatAtEpochMs is too far in the future.');
    }
    return {
        applicationId: principal.applicationId,
        workspaceId: principal.workspaceId,
        principalId: principal.principalId,
        clientInstanceId: command.clientInstanceId,
        sessionId: command.sessionId,
        generationId: command.input.generationId,
        generationVersion,
        status: 'active',
        presenceState: command.input.presenceState ?? 'online',
        transport: command.input.transport ?? 'unknown',
        connectionId: command.input.connectionId,
        authenticatedAtEpochMs: command.input.authenticatedAtEpochMs ?? connectedAt,
        connectedAtEpochMs: connectedAt,
        lastHeartbeatAtEpochMs: heartbeatAt,
        expiresAtEpochMs: command.input.expiresAtEpochMs ?? heartbeatAt + 24 * 60 * 60 * 1000,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}
