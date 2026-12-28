/** What a proof is made for: one handshake, of one protocol version, between two processes, on one connection. */
export interface ReplicaLinkProofSubject {
    readonly protocolVersion: number;
    readonly dialerStreamId: string;
    readonly acceptorStreamId: string;
    /** The accepting end's challenge on this connection. */
    readonly nonce: string;
}

/** What the dialing end sends for a challenge: its certificate, and its key's signature over the subject. */
export interface ReplicaLinkCredential {
    /** The certificate in DER, as base64. */
    readonly certificate: string;
    readonly signature: string;
}

export type ReplicaLinkProofRefusal =
    | 'not-a-certificate'
    | 'wrong-authority'
    | 'not-yet-valid'
    | 'expired'
    | 'bad-signature';

export type ReplicaLinkProofCheck =
    | Readonly<{ status: 'proven'; }>
    | Readonly<{ status: 'refused'; cause: ReplicaLinkProofRefusal; }>;

/**
 * How an end shows which host it is inside a connection (D1268). TLS already requires a certificate of the link
 * authority from both ends, but the runtime does not show the accepting end which one the dialing end presented;
 * this proof does.
 */
export interface ReplicaLinkIdentityPort {
    /** A challenge no earlier connection was given. */
    createNonce(): string;
    prove(subject: ReplicaLinkProofSubject): ReplicaLinkCredential;
    check(subject: ReplicaLinkProofSubject, credential: ReplicaLinkCredential): ReplicaLinkProofCheck;
}
