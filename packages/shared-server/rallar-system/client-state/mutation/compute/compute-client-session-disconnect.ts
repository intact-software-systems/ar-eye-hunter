import type { ClientSession } from '@shared/api/client-types.ts';

import { sameClientPrincipalRef } from '../../client-state-semantic-equality.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationRead
} from '../client-mutation-contracts.ts';
import { computeClientMutationNoOp, computeClientMutationResult } from './compute-client-mutation-result.ts';
import {
    bumpClientPrincipal,
    requireClientPrincipal,
    requireClientSession,
    toClientChildCandidate
} from './compute-client-mutation-state.ts';

type DisconnectCommand = Extract<
    ClientMutationCommand,
    { operation: 'disconnectSession' | 'disconnectAuthorisedWsSession'; }
>;

export function computeClientSessionDisconnect(
    input: Readonly<{ command: DisconnectCommand; read: ClientMutationRead; }>
): ClientMutationComputed {
    const { command, read } = input;
    const principal = requireClientPrincipal(read, command);
    const existing = requireClientSession(read, command);
    if (!isClientSessionGenerationActive(existing, command.input.generationId)) {
        return computeClientMutationNoOp({ command, read, persistIdempotency: false });
    }
    const heartbeatAt = Math.max(
        existing.lastHeartbeatAtEpochMs,
        command.input.lastHeartbeatAtEpochMs ?? existing.lastHeartbeatAtEpochMs
    );
    const disconnectedAt = Math.max(
        command.input.disconnectedAtEpochMs ?? command.facts.nowEpochMs,
        heartbeatAt
    );
    const session: ClientSession = {
        ...existing,
        status: 'disconnected',
        lastHeartbeatAtEpochMs: heartbeatAt,
        expiresAtEpochMs: Math.max(
            existing.expiresAtEpochMs,
            command.input.expiresAtEpochMs ?? existing.expiresAtEpochMs,
            heartbeatAt
        ),
        disconnectedAtEpochMs: disconnectedAt,
        disconnectReason: command.input.reason ?? 'closed'
    };
    const nextPrincipal = bumpClientPrincipal({
        principal,
        mutationInput: command.input,
        facts: command.facts,
        requestId: command.requestId,
        domain: 'presence',
        lastSeenAtEpochMs: disconnectedAt
    });
    return computeClientMutationResult({
        command,
        read,
        principal: nextPrincipal,
        instance: { operation: 'none' },
        session: toClientChildCandidate(read.session, session),
        eventType: 'session-disconnected',
        clientInstanceId: command.clientInstanceId,
        sessionId: command.sessionId
    });
}

/**
 * Whether an authorised WebSocket disconnect arrives for a socket generation an earlier close of it already ended: the
 * read holds the idempotency record of a close under this command's own request id, which names the session and the
 * generation, in this command's principal, and the session row holds that generation no longer active. A clean close
 * and a survivor's close of a lost server's generation are two commands of one close; the later is a no-op.
 */
export function isAuthorisedWsDisconnectOfEndedGeneration(
    command: ClientMutationCommand,
    read: ClientMutationRead
): boolean {
    if (command.operation !== 'disconnectAuthorisedWsSession' || read.idempotency === null || !read.session) {
        return false;
    }
    const stored = read.idempotency.value;
    return stored.requestId === command.requestId &&
        sameClientPrincipalRef(stored.receipt.aggregateRef, command.aggregateRef) &&
        !isClientSessionGenerationActive(read.session.value, command.input.generationId);
}

function isClientSessionGenerationActive(session: ClientSession, generationId: string): boolean {
    return session.generationId === generationId &&
        session.status === 'active' &&
        session.disconnectedAtEpochMs === null;
}
