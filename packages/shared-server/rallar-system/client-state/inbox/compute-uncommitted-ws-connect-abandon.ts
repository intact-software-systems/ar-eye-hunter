import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import {
    computeAppInboxCompletion,
    type AppInboxCompletionComputed,
    type AppInboxCompletionFacts
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import {
    computeAuthWsTicketConsumption,
    type AuthWsTicketConsumption
} from '../../auth/ws-ticket/auth-ws-ticket-consumption.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from './app-client-inbox-contracts.ts';
import type { InactiveAuthorisedWsSessionResult } from './client-state-inbox-result-codec.ts';

export interface ComputeUncommittedWsConnectAbandonInput {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly storedTicket: RuntimeStateEntry;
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
        ticketConsumption: computeAuthWsTicketConsumption(storedTicket),
        durableResult,
        completion: computeAppInboxCompletion({ ...completionFacts, durableResult, status: EntityStatus.COMPLETED })
    };
}
