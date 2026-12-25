import type { PersistedWebSocketTicket } from '../../../auth/persistence/persisted-auth-ticket.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationRead
} from '../client-mutation-contracts.ts';
import {
    assertClientMutationCommand,
    assertClientMutationFacts
} from '../command-validation/assert-client-mutation-command.ts';
import { assertClientMutationRead } from '../result-validation/assert-client-mutation-read.ts';
import { computeClientInstanceMutation } from './compute-client-instance-mutation.ts';
import { requireClientMutationReadSnapshot } from './compute-client-mutation-result.ts';
import { computeClientPrincipalMutation } from './compute-client-principal-mutation.ts';
import { computeClientSessionConnect } from './compute-client-session-connect.ts';
import { computeClientSessionDisconnect } from './compute-client-session-disconnect.ts';
import { computeClientSessionExpiry } from './compute-client-session-expiry.ts';
import { computeClientSessionHeartbeat } from './compute-client-session-heartbeat.ts';

interface ComputeClientMutationInput {
    readonly command: ClientMutationCommand;
    readonly read: ClientMutationRead;
}

interface ComputeAuthorisedWsConnectMutationInput extends ComputeClientMutationInput {
    /** The ticket the connect consumes: its version, given when it was issued, orders the connection. */
    readonly ticket: Pick<PersistedWebSocketTicket, 'generationVersion'>;
}

export function computeClientMutation(input: ComputeClientMutationInput): ClientMutationComputed {
    const { command, read } = input;
    const replayed = computeRecordedClientMutation(input);
    if (replayed !== undefined) {
        return replayed;
    }
    switch (command.operation) {
        case 'upsertPrincipal':
            return computeClientPrincipalMutation({ command, read });
        case 'upsertInstance':
            return computeClientInstanceMutation({ command, read });
        case 'connectSession':
            return computeClientSessionConnect({ command, read, generationVersion: command.facts.inboxRowNumber });
        case 'connectAuthorisedWsSession':
            throw new TypeError('An authorised WebSocket connect is computed with the ticket it consumes');
        case 'heartbeatSession':
            return computeClientSessionHeartbeat({ command, read });
        case 'disconnectSession':
        case 'disconnectAuthorisedWsSession':
            return computeClientSessionDisconnect({ command, read });
        case 'expireSession':
            return computeClientSessionExpiry({ command, read });
    }
}

/** An authorised WebSocket connect's mutation: the one mutation ordered by a number its own command does not carry. */
export function computeAuthorisedWsConnectMutation(
    input: ComputeAuthorisedWsConnectMutationInput
): ClientMutationComputed {
    const { command, read, ticket } = input;
    if (command.operation !== 'connectAuthorisedWsSession') {
        throw new TypeError('Only an authorised WebSocket connect is ordered by a ticket');
    }
    return computeRecordedClientMutation(input) ??
        computeClientSessionConnect({ command, read, generationVersion: ticket.generationVersion });
}

/** A valid command and read; the recorded outcome of a command whose request was already written, else undefined. */
function computeRecordedClientMutation(input: ComputeClientMutationInput): ClientMutationComputed | undefined {
    const { command, read } = input;
    assertClientMutationCommand(command);
    assertClientMutationFacts(command.facts);
    assertClientMutationRead(command, read);
    if (!read.idempotency) {
        return undefined;
    }
    return read.idempotency.value.commandHash === command.facts.commandHash
        ? {
            outcome: 'replay',
            receipt: read.idempotency.value.receipt,
            snapshot: requireClientMutationReadSnapshot(read, command),
            event: read.receiptEvent
        }
        : {
            outcome: 'idempotency-conflict',
            existingCommandHash: read.idempotency.value.commandHash,
            receivedCommandHash: command.facts.commandHash
        };
}
