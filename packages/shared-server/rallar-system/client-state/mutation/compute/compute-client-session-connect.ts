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

type ConnectCommand = Extract<ClientMutationCommand, { operation: 'connectSession' | 'connectAuthorisedWsSession'; }>;

interface ComputeClientSessionConnectInput {
    readonly command: ConnectCommand;
    readonly read: ClientMutationRead;
    /**
     * The number that orders this connect among its session's connections: an HTTP connect's own inbox row number, and
     * for an authorised WebSocket connect the version of the ticket it consumes, given when that ticket was issued.
     * Both are AppInbox row numbers, so one scale orders them on every API process.
     */
    readonly generationVersion: number;
}

export function computeClientSessionConnect(input: ComputeClientSessionConnectInput): ClientMutationComputed {
    const { command, read, generationVersion } = input;
    const existing = read.session?.value;
    if (existing?.generationId === command.input.generationId) {
        return computeClientMutationNoOp({ command, read });
    }
    if (existing && !isNewerClientSessionGeneration(generationVersion, existing)) {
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

/** A connect replaces the stored generation only with a greater number: larger is newer, whatever any clock says. */
export function isNewerClientSessionGeneration(generationVersion: number, stored: ClientSession): boolean {
    return generationVersion > stored.generationVersion;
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
