import { createPrivateKey, randomBytes, sign, verify, X509Certificate } from 'node:crypto';

import { readSubjectAlternativeNames } from './read-subject-alternative-names.ts';
import type {
    ReplicaLinkCredential,
    ReplicaLinkIdentityPort,
    ReplicaLinkProofCheck,
    ReplicaLinkProofSubject
} from './replica-link-identity-port.ts';
import type { ReplicaLinkTlsMaterial } from './replica-link-socket-port.ts';

/** Says what a signature is for, so a signature made for a link is of no use anywhere else the key signs. */
const PROOF_LABEL = 'rallar replica link proof';
const NONCE_BYTES = 32;

/**
 * The identity of a host that holds a certificate of the link authority (D1264, D1268): it proves the key of its
 * own certificate, and checks another host's certificate against the authority, the clock it is given and the
 * signature. `X509Certificate` compares no dates on Bun or Node, so this does. The proof is not bound to the TLS
 * session: the native WebSocket shows neither end a value of it to sign.
 */
export function createReplicaLinkCertificateIdentity(
    tls: ReplicaLinkTlsMaterial,
    wallClockEpochMs: () => number
): ReplicaLinkIdentityPort {
    const authority = new X509Certificate(tls.certificateAuthority);
    const ownCertificate = new X509Certificate(tls.certificate).raw.toString('base64');
    const ownKey = createPrivateKey(tls.privateKey);
    return {
        createNonce: () => randomBytes(NONCE_BYTES).toString('base64'),
        prove: (subject) => ({
            certificate: ownCertificate,
            signature: sign('sha256', toSignedBytes(subject), ownKey).toString('base64')
        }),
        check: (subject, credential) =>
            checkCredential({ authority, nowEpochMs: wallClockEpochMs(), subject, credential })
    };
}

interface CheckCredentialInput {
    readonly authority: X509Certificate;
    readonly nowEpochMs: number;
    readonly subject: ReplicaLinkProofSubject;
    readonly credential: ReplicaLinkCredential;
}

function checkCredential(input: CheckCredentialInput): ReplicaLinkProofCheck {
    const { authority, nowEpochMs, subject, credential } = input;
    const certificate = readCertificate(credential.certificate);
    if (certificate === undefined) {
        return { status: 'refused', cause: 'not-a-certificate' };
    }
    if (!certificate.verify(authority.publicKey)) {
        return { status: 'refused', cause: 'wrong-authority' };
    }
    if (nowEpochMs < Date.parse(certificate.validFrom)) {
        return { status: 'refused', cause: 'not-yet-valid' };
    }
    if (nowEpochMs > Date.parse(certificate.validTo)) {
        return { status: 'refused', cause: 'expired' };
    }
    if (!isSignedBy(certificate, subject, credential.signature)) {
        return { status: 'refused', cause: 'bad-signature' };
    }
    return { status: 'proven', certificateNames: readSubjectAlternativeNames(certificate.subjectAltName) };
}

function readCertificate(base64Der: string): X509Certificate | undefined {
    try {
        return new X509Certificate(Buffer.from(base64Der, 'base64'));
    }
    catch {
        return undefined;
    }
}

function isSignedBy(certificate: X509Certificate, subject: ReplicaLinkProofSubject, signature: string): boolean {
    try {
        return verify('sha256', toSignedBytes(subject), certificate.publicKey, Buffer.from(signature, 'base64'));
    }
    catch {
        return false;
    }
}

/** JSON of a fixed array: each part is quoted, so no part can lend its end to the next. */
function toSignedBytes(subject: ReplicaLinkProofSubject): Buffer {
    return Buffer.from(
        JSON.stringify([
            PROOF_LABEL,
            subject.protocolVersion,
            subject.dialerStreamId,
            subject.acceptorStreamId,
            subject.nonce
        ])
    );
}
