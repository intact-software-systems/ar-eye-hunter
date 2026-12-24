import { createPrivateKey, randomBytes, sign, verify, X509Certificate, type KeyObject } from 'node:crypto';

import { isCertificateForAddress, toHost } from './is-certificate-for-address.ts';
import { REPLICA_LINK_MAX_CERTIFICATE_BYTES, REPLICA_LINK_PROTOCOL_VERSION } from './replica-link-frame.ts';
import type {
    ReplicaLinkCredential,
    ReplicaLinkIdentityPort,
    ReplicaLinkProofCheck,
    ReplicaLinkProofRefusal,
    ReplicaLinkProofSubject
} from './replica-link-identity-port.ts';
import type { ReplicaLinkTlsMaterial } from './replica-link-socket-port.ts';

/** Says what a signature is for, so a signature made for a link is of no use anywhere else the key signs. */
const PROOF_LABEL = 'rallar replica link proof';
const NONCE_BYTES = 32;
/** The extended key usages of a certificate that serves the listening and the dialing end of a TLS connection. */
const BOTH_ENDS_KEY_USAGES = ['1.3.6.1.5.5.7.3.1', '1.3.6.1.5.5.7.3.2'];
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu;

export interface CreateReplicaLinkCertificateIdentityInput {
    readonly tls: ReplicaLinkTlsMaterial;
    /** The `wss:` address this process publishes: its peers hold its certificate to the host of it. */
    readonly advertisedAddress: string;
    readonly wallClockEpochMs: () => number;
}

/**
 * The identity of a host that holds a certificate of a link authority (D1264, D1268): it proves the key of its
 * own certificate, and checks another host's certificate against the authorities, the clock it is given and the
 * signature. `X509Certificate` compares no dates on Bun or Node, so this does. The proof is not bound to the TLS
 * session: the native WebSocket shows neither end a value of it to sign.
 *
 * The authority text may hold several certificates, as it does for the one rollout that trusts the old and the
 * new authority; a certificate of any of them is taken.
 *
 * Throws, with a message an operator can act on, when this host could not hold a link with what it was given:
 * it proves itself to itself once, and holds its certificate to its own address and to the two uses TLS will ask
 * of it, so a wrong file stops the start instead of showing as a refusal on a peer.
 */
export function createReplicaLinkCertificateIdentity(
    input: CreateReplicaLinkCertificateIdentityInput
): ReplicaLinkIdentityPort {
    const { tls, advertisedAddress, wallClockEpochMs } = input;
    const authorities = readAuthorities(tls.certificateAuthority);
    const ownCertificate = readOwnCertificate(tls.certificate);
    const ownKey = readOwnKey(tls.privateKey);
    const identity: ReplicaLinkIdentityPort = {
        createNonce: () => randomBytes(NONCE_BYTES).toString('base64'),
        prove: (subject) => ({
            certificate: ownCertificate.raw.toString('base64'),
            signature: sign('sha256', toSignedBytes(subject), ownKey).toString('base64')
        }),
        check: (subject, credential) =>
            checkCredential({ authorities, nowEpochMs: wallClockEpochMs(), subject, credential })
    };
    assertProvesItself(identity, ownCertificate, ownKey);
    assertServesAddress(ownCertificate, advertisedAddress);
    return identity;
}

function readAuthorities(pem: string): readonly X509Certificate[] {
    const certificates = pem.match(PEM_CERTIFICATE) ?? [];
    if (certificates.length === 0) {
        throw new Error('The replica link authority file, RALLAR_REPLICA_LINK_CA_PATH, holds no PEM certificate.');
    }
    return certificates.map((certificate, index) => {
        try {
            return new X509Certificate(certificate);
        }
        catch {
            throw new Error(
                'The replica link authority file, RALLAR_REPLICA_LINK_CA_PATH, holds a certificate that cannot be ' +
                    `read: number ${index + 1} of ${certificates.length}.`
            );
        }
    });
}

function readOwnCertificate(pem: string): X509Certificate {
    try {
        return new X509Certificate(pem);
    }
    catch {
        throw new Error('The replica link certificate cannot be read as a PEM certificate.');
    }
}

function readOwnKey(pem: string): KeyObject {
    try {
        return createPrivateKey(pem);
    }
    catch {
        throw new Error('The replica link private key cannot be read as a PEM private key.');
    }
}

/**
 * One handshake of this host with itself, on the checks every peer will make, and the one bound a peer cannot
 * report by name: a certificate over the frame bound only shows there as a frame that is too large.
 */
function assertProvesItself(identity: ReplicaLinkIdentityPort, certificate: X509Certificate, key: KeyObject): void {
    if (certificate.raw.length > REPLICA_LINK_MAX_CERTIFICATE_BYTES) {
        throw new Error(
            `The replica link certificate is ${certificate.raw.length} bytes of DER; at most ` +
                `${REPLICA_LINK_MAX_CERTIFICATE_BYTES} fit one frame of a link. An EC certificate fits, and so does ` +
                'an RSA certificate of 2,048 bits that an EC authority signed.'
        );
    }
    const subject: ReplicaLinkProofSubject = {
        protocolVersion: REPLICA_LINK_PROTOCOL_VERSION,
        dialerStreamId: 'self',
        acceptorStreamId: 'self',
        nonce: identity.createNonce()
    };
    const check = identity.check(subject, proveOrThrow(identity, subject, key));
    if (check.status === 'refused') {
        throw new Error(OWN_REFUSAL_MESSAGES[check.cause](certificate));
    }
}

/** What a peer's TLS and verifier will ask of the certificate itself, whoever holds its key. */
function assertServesAddress(certificate: X509Certificate, advertisedAddress: string): void {
    if (!isCertificateForAddress(certificate, advertisedAddress)) {
        throw new Error(
            `The replica link certificate names ${certificate.subjectAltName ?? 'no host'}, not ` +
                `${toHost(advertisedAddress)}, the host of this process's advertised address. A wildcard name does ` +
                'not count.'
        );
    }
    const usages = certificate.keyUsage;
    if (usages !== undefined && !BOTH_ENDS_KEY_USAGES.every((usage) => usages.includes(usage))) {
        throw new Error(
            'The replica link certificate does not serve both ends of a link: its extended key usage must hold ' +
                'serverAuth and clientAuth, or be absent.'
        );
    }
}

function proveOrThrow(
    identity: ReplicaLinkIdentityPort,
    subject: ReplicaLinkProofSubject,
    key: KeyObject
): ReplicaLinkCredential {
    try {
        return identity.prove(subject);
    }
    catch {
        throw new Error(
            `The replica link private key (${key.asymmetricKeyType}) cannot sign a proof; an EC or an RSA key can.`
        );
    }
}

const OWN_REFUSAL_MESSAGES: Readonly<Record<ReplicaLinkProofRefusal, (certificate: X509Certificate) => string>> = {
    'not-a-certificate': () => 'The replica link certificate cannot be read as a PEM certificate.',
    'wrong-authority': () => 'The replica link certificate is not issued by a configured replica link authority.',
    'not-yet-valid': (certificate) => `The replica link certificate is not valid before ${certificate.validFrom}.`,
    expired: (certificate) => `The replica link certificate expired on ${certificate.validTo}.`,
    'bad-signature': () => 'The replica link private key is not the key of the replica link certificate.'
};

interface CheckCredentialInput {
    readonly authorities: readonly X509Certificate[];
    readonly nowEpochMs: number;
    readonly subject: ReplicaLinkProofSubject;
    readonly credential: ReplicaLinkCredential;
}

function checkCredential(input: CheckCredentialInput): ReplicaLinkProofCheck {
    const { authorities, nowEpochMs, subject, credential } = input;
    const certificate = readCertificate(credential.certificate);
    if (certificate === undefined) {
        return { status: 'refused', cause: 'not-a-certificate' };
    }
    if (!authorities.some((authority) => certificate.verify(authority.publicKey))) {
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
    return { status: 'proven' };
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
