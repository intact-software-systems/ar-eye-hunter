import {
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionString
} from '../../../al-admission-value-validation.ts';

/** The connection a producer admitted a session on, as that session's client row named it at admission. */
export interface ALOutboundAdmittedConnection {
    readonly generationId: string;
    /**
     * `ClientSession.generationVersion`, an AppInbox row number: a safe integer of at least 1, where larger is newer
     * and the numbers of one session are not consecutive. Never `GroupPresenceSession.generationVersion`, which is a connect timestamp.
     */
    readonly generationVersion: number;
}

/**
 * Decodes the stored record of admitted connections, keyed within `admittedAudience`: the one decoder of every stored
 * shape that carries it. A holder that froze no audience passes none and is refused; a record that names no session
 * is refused too, its holder stores no record instead.
 */
export function decodeALOutboundAdmittedConnections(
    value: unknown,
    admittedAudience: readonly string[] | undefined
): Readonly<Record<string, ALOutboundAdmittedConnection>> {
    if (admittedAudience === undefined) {
        throw new TypeError('Admitted connections require a frozen audience');
    }
    const connections = Object.entries(decodeALAdmissionRecord(value, [], admittedAudience));
    if (connections.length === 0) {
        throw new TypeError('Admitted connections name no session');
    }
    return Object.fromEntries(
        connections.map(([sessionId, connection]) => [sessionId, decodeALOutboundAdmittedConnection(connection)])
    );
}

/**
 * The admitted connections an audience narrowed after admission still names, as the field its holder carries: no field
 * once the audience keeps none of the named sessions, as a holder stores no record that names no session.
 */
export function toALOutboundAdmittedConnectionsWithin(
    connections: Readonly<Record<string, ALOutboundAdmittedConnection>> | undefined,
    audience: readonly string[] | undefined
): { readonly admittedConnections?: Readonly<Record<string, ALOutboundAdmittedConnection>>; } {
    const sessionIds = new Set(audience);
    const kept = Object.entries(connections ?? {}).filter(([sessionId]) => sessionIds.has(sessionId));
    return kept.length === 0 ? {} : { admittedConnections: Object.fromEntries(kept) };
}

function decodeALOutboundAdmittedConnection(value: unknown): ALOutboundAdmittedConnection {
    const connection = decodeALAdmissionRecord(value, ['generationId', 'generationVersion']);
    const generationVersion = decodeALAdmissionNumber(connection.generationVersion);
    if (generationVersion < 1) {
        throw new TypeError('Admitted connection generation version must be at least 1');
    }
    return { generationId: decodeALAdmissionString(connection.generationId), generationVersion };
}
