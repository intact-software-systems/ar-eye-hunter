import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import type { AuthPersistenceOperation } from '../mutation/auth-mutation-contracts.ts';
import { writeAuthPersistenceOperation } from '../mutation/write-auth-mutation.ts';
import { WS_AUTH_TICKETS_NAMESPACE } from '../persistence/auth-storage-keys.ts';
import type { PersistedAuthSession } from '../persistence/persisted-auth-session.ts';
import type { PersistedWebSocketTicket } from '../persistence/persisted-auth-ticket.ts';

/**
 * One issue of a ticket. A repeated issue request stores the same digest again once its finished row expired, so the
 * issue time the upgrade route read tells the ticket it was presented from the one that replaced it.
 */
export interface PresentedWsTicket {
    readonly ticketDigest: string;
    readonly ticketIssuedAtEpochMs: number;
}

/** The ticket an upgrade presented and the session the route read for it, captured when the connect was enqueued. */
export interface AuthWsTicketConsumptionClaim extends PresentedWsTicket {
    readonly clientId: string;
    readonly sessionId: string;
    readonly sessionIssuedAtEpochMs: number;
    readonly sessionExpiresAtEpochMs: number;
    readonly capturedAtEpochMs: number;
}

export interface AuthWsTicketConsumptionRead {
    readonly ticket: RuntimeStateEntryValue<PersistedWebSocketTicket> | null;
    readonly session: RuntimeStateEntryValue<PersistedAuthSession> | null;
}

export type AuthWsTicketConsumptionIssue =
    | 'ticket-missing'
    | 'ticket-expired'
    | 'ticket-issued-again'
    | 'ticket-session-differs'
    | 'session-missing'
    | 'session-differs'
    | 'session-expired';

export type AuthWsTicketConsumption = Extract<AuthPersistenceOperation, { kind: 'delete'; }>;

export function validateAuthWsTicketConsumption(
    claim: AuthWsTicketConsumptionClaim,
    read: AuthWsTicketConsumptionRead
): readonly AuthWsTicketConsumptionIssue[] {
    const ticket = read.ticket?.value;
    const session = read.session?.value;
    const issues: AuthWsTicketConsumptionIssue[] = [];
    if (ticket === undefined) {
        issues.push('ticket-missing');
    }
    else if (ticket.expiresAtEpochMs <= claim.capturedAtEpochMs) {
        issues.push('ticket-expired');
    }
    if (ticket !== undefined && !isPresentedWsTicket(ticket, claim)) {
        issues.push('ticket-issued-again');
    }
    if (ticket !== undefined && (ticket.sessionId !== claim.sessionId || ticket.clientId !== claim.clientId)) {
        issues.push('ticket-session-differs');
    }
    if (session === undefined) {
        issues.push('session-missing');
        return issues;
    }
    if (
        session.sessionId !== claim.sessionId || session.clientId !== claim.clientId ||
        session.issuedAtEpochMs !== claim.sessionIssuedAtEpochMs ||
        session.expiresAtEpochMs !== claim.sessionExpiresAtEpochMs ||
        (ticket !== undefined && ticket.accessTokenDigest !== session.accessTokenDigest)
    ) {
        issues.push('session-differs');
    }
    if (session.expiresAtEpochMs <= claim.capturedAtEpochMs) {
        issues.push('session-expired');
    }
    return issues;
}

/** Whether the row stored under the presented digest still is that ticket: the identity a connect and its abandon share. */
export function isPresentedWsTicket(stored: PersistedWebSocketTicket, presented: PresentedWsTicket): boolean {
    return stored.issuedAtEpochMs === presented.ticketIssuedAtEpochMs;
}

export function computeAuthWsTicketConsumption(
    storedTicket: Pick<RuntimeStateEntry, 'key' | 'revision'>
): AuthWsTicketConsumption {
    return {
        kind: 'delete',
        namespace: WS_AUTH_TICKETS_NAMESPACE,
        key: storedTicket.key,
        expectedRevision: storedTicket.revision
    };
}

/**
 * The first guard of a connect and of the abandon that ends an uncommitted one: a ticket consumed since the read is a
 * write conflict, so exactly one of the two spends it.
 */
export async function writeAuthWsTicketConsumption(
    transaction: PSqlSql,
    consumption: AuthWsTicketConsumption
): Promise<void> {
    await writeAuthPersistenceOperation(transaction, consumption);
}
