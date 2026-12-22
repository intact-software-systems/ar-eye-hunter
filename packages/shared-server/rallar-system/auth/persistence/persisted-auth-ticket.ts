import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    assertExactAuthPersistenceKeys,
    decodeAuthPersistenceObject,
    decodeAuthPersistenceString
} from './auth-persistence-value-decoding.ts';
import { decodeAuthPersistenceLifecycle } from './persisted-auth-session.ts';

/** The fields a WebSocket ticket and an agent session ticket both store. */
export interface PersistedAuthTicketBinding extends JsonWireObject {
    readonly ticketDigest: string;
    readonly accessTokenDigest: string;
    readonly sessionId: string;
    readonly clientId: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export interface PersistedWebSocketTicket extends PersistedAuthTicketBinding {
    /**
     * The version of the connection generation that consumes this ticket: the ticket-issue request's own AppInbox row
     * number, copied here by the issue's transaction. A ticket issued later holds a greater number.
     */
    readonly generationVersion: number;
}

export interface PersistedAgentSessionTicket extends PersistedAuthTicketBinding {
    readonly agentId: string;
}

/**
 * Whether a stored WebSocket ticket row was issued before tickets carried a generation version. Such a ticket orders
 * no connection, so every reader treats the row as no ticket and its connect is rejected; the row leaves with its own
 * expiry, 30 s after its issue.
 */
export function isUnversionedWebSocketTicket(input: JsonWireValue): boolean {
    const ticket = decodeAuthPersistenceObject(
        decodeJsonWireValue(input, 'Persisted websocket ticket'),
        'Persisted websocket ticket'
    );
    return !Object.hasOwn(ticket, 'generationVersion');
}

export function decodePersistedWebSocketTicket(
    input: JsonWireValue
): PersistedWebSocketTicket {
    const ticket = decodeAuthPersistenceObject(
        decodeJsonWireValue(input, 'Persisted websocket ticket'),
        'Persisted websocket ticket'
    );
    assertExactAuthPersistenceKeys(
        ticket,
        [
            'ticketDigest',
            'accessTokenDigest',
            'sessionId',
            'clientId',
            'issuedAtEpochMs',
            'expiresAtEpochMs',
            'generationVersion'
        ],
        'Persisted websocket ticket'
    );
    if (!Number.isSafeInteger(ticket.generationVersion) || (ticket.generationVersion as number) < 1) {
        throw new TypeError('Persisted websocket ticket generationVersion must be a positive safe integer');
    }
    return {
        ...decodePersistedAuthTicket(ticket, 'Persisted websocket ticket'),
        generationVersion: ticket.generationVersion as number
    };
}

export function decodePersistedAgentSessionTicket(
    input: JsonWireValue
): PersistedAgentSessionTicket {
    const ticket = decodeAuthPersistenceObject(
        decodeJsonWireValue(input, 'Persisted agent session ticket'),
        'Persisted agent session ticket'
    );
    assertExactAuthPersistenceKeys(
        ticket,
        [
            'ticketDigest',
            'accessTokenDigest',
            'sessionId',
            'clientId',
            'agentId',
            'issuedAtEpochMs',
            'expiresAtEpochMs'
        ],
        'Persisted agent session ticket'
    );
    const decoded = decodePersistedAuthTicket(ticket, 'Persisted agent session ticket');
    return {
        ...decoded,
        agentId: decodeAuthPersistenceString(
            ticket.agentId,
            'Persisted agent session ticket agentId'
        )
    };
}

function decodePersistedAuthTicket(
    ticket: JsonWireObject,
    label: string
): PersistedAuthTicketBinding {
    const lifecycle = decodeAuthPersistenceLifecycle(ticket, label);
    return {
        ticketDigest: decodeAuthPersistenceString(ticket.ticketDigest, `${label} ticketDigest`),
        accessTokenDigest: decodeAuthPersistenceString(
            ticket.accessTokenDigest,
            `${label} accessTokenDigest`
        ),
        sessionId: decodeAuthPersistenceString(ticket.sessionId, `${label} sessionId`),
        clientId: decodeAuthPersistenceString(ticket.clientId, `${label} clientId`),
        issuedAtEpochMs: lifecycle.issuedAtEpochMs,
        expiresAtEpochMs: lifecycle.expiresAtEpochMs
    };
}
