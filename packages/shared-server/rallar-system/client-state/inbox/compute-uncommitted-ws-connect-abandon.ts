import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import {
    computeAppInboxCompletion,
    type AppInboxCompletionComputed,
    type AppInboxCompletionFacts
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import type { PersistedWebSocketTicket } from '../../auth/persistence/persisted-auth-ticket.ts';
import {
    computeAuthWsTicketConsumption,
    type AuthWsTicketConsumption
} from '../../auth/ws-ticket/auth-ws-ticket-consumption.ts';
import {
    toClientMutationValidationIssue,
    type ClientMutationValidationIssue
} from '../validation/client-mutation-rejection.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from './app-client-inbox-contracts.ts';
import type { InactiveAuthorisedWsSessionResult } from './client-state-inbox-result-codec.ts';

export interface ComputeUncommittedWsConnectAbandonInput {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly storedTicket: RuntimeStateEntryValue<PersistedWebSocketTicket>;
    readonly completionFacts: AppInboxCompletionFacts;
}

export interface UncommittedWsConnectAbandonComputed {
    readonly ticketConsumption: AuthWsTicketConsumption;
    readonly durableResult: InactiveAuthorisedWsSessionResult;
    readonly completion: AppInboxCompletionComputed<InactiveAuthorisedWsSessionResult>;
}

/** The connect has written neither a session nor a holder record, so spending its ticket is all there is to undo. */
export function computeUncommittedWsConnectAbandon(
    { connection, storedTicket, completionFacts }: ComputeUncommittedWsConnectAbandonInput
): UncommittedWsConnectAbandonComputed {
    const durableResult: InactiveAuthorisedWsSessionResult = {
        status: 'inactive',
        sessionId: connection.authSession.sessionId,
        generationId: connection.generationId
    };
    return {
        ticketConsumption: computeAuthWsTicketConsumption(storedTicket.entry),
        durableResult,
        completion: computeAppInboxCompletion({ ...completionFacts, durableResult, status: EntityStatus.COMPLETED })
    };
}

/** An abandon may spend only the ticket that was issued to the session and client of the connection it ends. */
export function validateUncommittedWsConnectAbandon(
    { connection, storedTicket }: Pick<ComputeUncommittedWsConnectAbandonInput, 'connection' | 'storedTicket'>
): readonly ClientMutationValidationIssue[] {
    const { sessionId, clientId } = connection.authSession;
    const issues: ClientMutationValidationIssue[] = [];
    if (storedTicket.value.sessionId !== sessionId) {
        issues.push(toClientMutationValidationIssue(
            'storedTicket.sessionId',
            'Stored WebSocket ticket session differs from the abandoned connection.'
        ));
    }
    if (storedTicket.value.clientId !== clientId) {
        issues.push(toClientMutationValidationIssue(
            'storedTicket.clientId',
            'Stored WebSocket ticket client differs from the abandoned connection.'
        ));
    }
    return issues;
}
