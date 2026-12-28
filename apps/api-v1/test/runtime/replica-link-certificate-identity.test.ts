import { afterAll, describe, expect, test } from 'bun:test';
import { X509Certificate } from 'node:crypto';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createReplicaLinkPeerVerifier } from '@shared-server/rallar-system/replica-link/create-replica-link-peer-verifier.ts';
import { REPLICA_LINK_MAX_FRAME_BYTES, REPLICA_LINK_PROTOCOL_VERSION } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import type { ReplicaLinkTlsMaterial } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';

import { createTestCertificateAuthority } from './replica-link-test-certificates.ts';

const authority = createTestCertificateAuthority();
const otherAuthority = createTestCertificateAuthority();
afterAll(() => {
    authority.remove();
    otherAuthority.remove();
});
const hostA = authority.issue(['10.0.0.1', 'a.internal']);
const hostB = authority.issue(['10.0.0.2']);
const DAY_MS = 86_400_000;
const now = Date.now();
const SUBJECT = { protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, dialerStreamId: 'a', acceptorStreamId: 'b', nonce: 'bm9uY2U=' };

/** The identity of a process reached at `host`, by the clock given. */
const identityAt = (host: string, tls: ReplicaLinkTlsMaterial, wallClockEpochMs: () => number = Date.now) =>
    createReplicaLinkCertificateIdentity({ tls, advertisedAddress: `wss://${host}:8443`, wallClockEpochMs });
const dialer = identityAt('a.internal', hostA);
/** An accepting end made while its own certificate is valid, whose clock a test then moves. */
const acceptorWithClock = () => {
    const clock = { epochMs: Date.now() };
    return { clock, identity: identityAt('10.0.0.2', hostB, () => clock.epochMs) };
};
const acceptor = identityAt('10.0.0.2', hostB);
/** The largest certificate, in bytes of DER, whose base64 form fits one frame of 1,024 bytes with the frame's own 39. */
const MAX_CERTIFICATE_BYTES = 738;
const derBytesOf = (tls: ReplicaLinkTlsMaterial): number => new X509Certificate(tls.certificate).raw.length;

describe('a replica link identity made of a host\'s certificate', () => {
    test('proves itself to another host of the same authority', () => {
        expect(acceptor.check(SUBJECT, dialer.prove(SUBJECT))).toEqual({ status: 'proven' });
    });

    test('the certificate and the proof each fit a frame', () => {
        const { certificate, signature } = dialer.prove(SUBJECT);

        expect(JSON.stringify({ kind: 'certificate', certificate }).length).toBeLessThan(900);
        expect(JSON.stringify({ kind: 'proof', signature }).length).toBeLessThan(150);
    });

    test('makes a nonce of 32 random bytes, another each time', () => {
        const nonces = [acceptor.createNonce(), acceptor.createNonce()];

        expect(nonces.map((nonce) => Buffer.from(nonce, 'base64').length)).toEqual([32, 32]);
        expect(nonces[0]).not.toBe(nonces[1]);
    });

    test.each(
        [
            ['protocolVersion', 1],
            ['dialerStreamId', 'c'],
            ['acceptorStreamId', 'c'],
            ['nonce', 'b3RoZXI=']
        ] as const
    )('refuses a proof made for another %s', (field, value) => {
        expect(acceptor.check(SUBJECT, dialer.prove({ ...SUBJECT, [field]: value }))).toEqual({
            status: 'refused',
            cause: 'bad-signature'
        });
    });

    test('keeps the parts of what it signs apart: a stream id cannot lend its end to the next part', () => {
        const proof = dialer.prove({ ...SUBJECT, dialerStreamId: 'a\u0000b', acceptorStreamId: 'c' });

        expect(acceptor.check({ ...SUBJECT, dialerStreamId: 'a', acceptorStreamId: 'b\u0000c' }, proof).status).toBe('refused');
    });

    test('refuses a certificate another authority issued', () => {
        const rogue = identityAt('10.0.0.1', otherAuthority.issue(['10.0.0.1']));

        expect(acceptor.check(SUBJECT, rogue.prove(SUBJECT))).toEqual({ status: 'refused', cause: 'wrong-authority' });
    });

    test('refuses a certificate with one bit changed', () => {
        const { certificate, signature } = dialer.prove(SUBJECT);
        const bytes = Buffer.from(certificate, 'base64');
        bytes[bytes.length - 80] = bytes[bytes.length - 80]! ^ 1;

        expect(acceptor.check(SUBJECT, { certificate: bytes.toString('base64'), signature })).toEqual({
            status: 'refused',
            cause: 'wrong-authority'
        });
    });

    test('refuses text that is not a certificate', () => {
        expect(acceptor.check(SUBJECT, { certificate: 'bm90IGEgY2VydGlmaWNhdGU=', signature: 'eA==' })).toEqual({
            status: 'refused',
            cause: 'not-a-certificate'
        });
    });

    test('refuses another host\'s certificate with a proof signed by its own key', () => {
        const other = identityAt('10.0.0.2', hostB).prove(SUBJECT);

        expect(acceptor.check(SUBJECT, { certificate: other.certificate, signature: dialer.prove(SUBJECT).signature })).toEqual({
            status: 'refused',
            cause: 'bad-signature'
        });
    });

    test('refuses a certificate before its first day and after its last, by the clock it was given', () => {
        const credential = dialer.prove(SUBJECT);
        const { clock, identity } = acceptorWithClock();
        const checkAt = (epochMs: number) => {
            clock.epochMs = epochMs;
            return identity.check(SUBJECT, credential);
        };

        expect(checkAt(now - DAY_MS)).toEqual({ status: 'refused', cause: 'not-yet-valid' });
        expect(checkAt(now + 3 * DAY_MS)).toEqual({ status: 'refused', cause: 'expired' });
        expect(checkAt(now + DAY_MS).status).toBe('proven');
    });

    test('takes a certificate at its first and at its last millisecond, and at neither one before or after', () => {
        const credential = dialer.prove(SUBJECT);
        const certificate = new X509Certificate(hostA.certificate);
        const [validFromMs, validToMs] = [Date.parse(certificate.validFrom), Date.parse(certificate.validTo)];
        const { clock, identity } = acceptorWithClock();
        const checkAt = (epochMs: number) => {
            clock.epochMs = epochMs;
            return identity.check(SUBJECT, credential);
        };

        expect(checkAt(validFromMs - 1)).toEqual({ status: 'refused', cause: 'not-yet-valid' });
        expect(checkAt(validFromMs).status).toBe('proven');
        expect(checkAt(validToMs).status).toBe('proven');
        expect(checkAt(validToMs + 1)).toEqual({ status: 'refused', cause: 'expired' });
    });

    test('refuses a certificate that a host\'s certificate issued, also when that host\'s certificate says it may issue', () => {
        const issuingHost = authority.issue(['10.0.0.7'], { mayIssue: true });
        const minted = identityAt('10.0.0.1', {
            ...authority.issueSignedBy(issuingHost, ['10.0.0.1']),
            certificateAuthority: issuingHost.certificate
        });

        expect(acceptor.check(SUBJECT, minted.prove(SUBJECT))).toEqual({ status: 'refused', cause: 'wrong-authority' });
    });
});

describe('a process that checks its own replica link identity when it starts', () => {
    const identityOf = (tls: ReplicaLinkTlsMaterial, clockOffsetMs = 0) =>
        identityAt(tls.certificate === hostA.certificate ? '10.0.0.1' : '10.0.0.3', tls, () => Date.now() + clockOffsetMs);

    test('the certificate that fits one frame is at most 738 bytes of DER, at a frame bound of 1,024', () => {
        expect(REPLICA_LINK_MAX_FRAME_BYTES).toBe(1_024);
        const frameOf = (bytes: number) => JSON.stringify({ kind: 'certificate', certificate: Buffer.alloc(bytes).toString('base64') });
        expect(frameOf(MAX_CERTIFICATE_BYTES).length).toBeLessThanOrEqual(REPLICA_LINK_MAX_FRAME_BYTES);
        expect(frameOf(MAX_CERTIFICATE_BYTES + 1).length).toBeGreaterThan(REPLICA_LINK_MAX_FRAME_BYTES);
    });

    test.each(
        [
            ['an EC P-256 key', 'ec-p256'],
            ['an EC P-384 key', 'ec-p384'],
            ['an RSA key of 2,048 bits, signed by the EC authority', 'rsa-2048']
        ] as const
    )('starts with %s, and another host takes its proof', (_name, key) => {
        const host = authority.issue(['10.0.0.3'], { key });

        expect(derBytesOf(host)).toBeLessThanOrEqual(MAX_CERTIFICATE_BYTES);
        expect(acceptor.check(SUBJECT, identityOf(host).prove(SUBJECT))).toEqual({ status: 'proven' });
    });

    test('refuses to start with an RSA certificate that an RSA authority signed: it does not fit a frame', () => {
        const rsaAuthority = createTestCertificateAuthority('rsa-2048');
        try {
            const host = rsaAuthority.issue(['10.0.0.3'], { key: 'rsa-2048' });

            expect(derBytesOf(host)).toBeGreaterThan(MAX_CERTIFICATE_BYTES);
            expect(() => identityOf(host)).toThrow(
                `The replica link certificate is ${derBytesOf(host)} bytes of DER; at most 738 fit one frame of a link.`
            );
        }
        finally {
            rsaAuthority.remove();
        }
    });

    test('refuses to start with an RSA key of 3,072 bits: its certificate does not fit a frame', () => {
        const host = authority.issue(['10.0.0.3'], { key: 'rsa-3072' });

        expect(() => identityOf(host)).toThrow(/bytes of DER; at most 738 fit one frame of a link\./u);
    });

    test('refuses to start with an Ed25519 key, which cannot sign a proof', () => {
        expect(() => identityOf(authority.issue(['10.0.0.3'], { key: 'ed25519' }))).toThrow(
            'The replica link private key (ed25519) cannot sign a proof; an EC or an RSA key can.'
        );
    });

    test('refuses to start with a private key that is not the certificate\'s', () => {
        expect(() => identityOf({ ...hostA, privateKey: hostB.privateKey })).toThrow(
            'The replica link private key is not the key of the replica link certificate.'
        );
    });

    test('refuses to start with a certificate that the configured authority did not issue', () => {
        expect(() => identityOf({ ...hostA, certificateAuthority: otherAuthority.certificate })).toThrow(
            'The replica link certificate is not issued by a configured replica link authority.'
        );
    });

    test('refuses to start before the certificate\'s first day and after its last', () => {
        expect(() => identityOf(hostA, -DAY_MS)).toThrow(/^The replica link certificate is not valid before /u);
        expect(() => identityOf(hostA, 3 * DAY_MS)).toThrow(/^The replica link certificate expired on /u);
    });

    test.each(
        [
            ['a certificate file', { ...hostA, certificate: 'not PEM' }, 'The replica link certificate cannot be read as a PEM certificate.'],
            ['a private key file', { ...hostA, privateKey: 'not PEM' }, 'The replica link private key cannot be read as a PEM private key.'],
            [
                'an authority file',
                { ...hostA, certificateAuthority: 'not PEM' },
                'The replica link authority file, RALLAR_REPLICA_LINK_CA_PATH, holds no PEM certificate.'
            ],
            [
                'an authority file whose second certificate is damaged',
                { ...hostA, certificateAuthority: `${authority.certificate}-----BEGIN CERTIFICATE-----\nbm90IG9uZQ==\n-----END CERTIFICATE-----\n` },
                'The replica link authority file, RALLAR_REPLICA_LINK_CA_PATH, holds a certificate that cannot be read: number 2 of 2.'
            ]
        ] as const
    )('refuses to start with %s that cannot be read, and says which', (_name, tls, message) => {
        expect(() => identityOf(tls)).toThrow(message);
    });
});

describe('a replica link identity while the authority is renewed', () => {
    const renewed = createTestCertificateAuthority();
    afterAll(() => renewed.remove());
    const both = `${authority.certificate}${renewed.certificate}`;
    const bothReversed = `${renewed.certificate}${authority.certificate}`;
    const oldHost = authority.issue(['10.0.0.1']);
    const newHost = renewed.issue(['10.0.0.2']);

    test.each(
        [
            ['the old authority first', both],
            ['the new authority first', bothReversed]
        ] as const
    )('with both authorities trusted, %s, a host of either starts and takes the proof of a host of the other', (_name, certificateAuthority) => {
        const onOld = identityAt('10.0.0.1', { ...oldHost, certificateAuthority });
        const onNew = identityAt('10.0.0.2', { ...newHost, certificateAuthority });

        expect(onNew.check(SUBJECT, onOld.prove(SUBJECT))).toEqual({ status: 'proven' });
        expect(onOld.check(SUBJECT, onNew.prove(SUBJECT))).toEqual({ status: 'proven' });
    });

    test('a host that trusts the new authority alone refuses a host of the old one', () => {
        const onOld = identityAt('10.0.0.1', { ...oldHost, certificateAuthority: both });
        const onNewAlone = identityAt('10.0.0.2', newHost);

        expect(onNewAlone.check(SUBJECT, onOld.prove(SUBJECT))).toEqual({ status: 'refused', cause: 'wrong-authority' });
    });
});

describe('the verifier that holds a peer to the host its lease row names', () => {
    /** Whether a peer that showed a certificate for `names` is taken for the lease row that holds `address`. */
    const verify = (address: string | undefined, names: readonly string[]): Promise<boolean> =>
        createReplicaLinkPeerVerifier(() => Promise.resolve(address))({
            streamId: 'a',
            transport: {
                remoteAddress: undefined,
                certificate: new X509Certificate(authority.issue(names).certificate).raw.toString('base64')
            }
        });

    test.each(
        [
            ['one of several names', 'wss://a.internal:8443', ['10.0.0.1', 'a.internal']],
            ['a DNS name in other letter case', 'wss://localhost:8443', ['LocalHost']],
            ['an IPv6 address the certificate writes in full', 'wss://[::1]:8443', ['0:0:0:0:0:0:0:1']]
        ] as const
    )('accepts %s', async (_name, address, names) => {
        expect(await verify(address, names)).toBe(true);
    });

    test.each(
        [
            ['another host', 'wss://a.internal:8443', ['b.internal']],
            ['another IPv6 address', 'wss://[::2]:8443', ['::1']],
            ['a wildcard that covers the host', 'wss://a.b.internal:8443', ['*.b.internal']],
            ['a host that starts with a dot, which is no host but every host below it', 'wss://.internal:8443', ['a.internal']],
            ['a host whose first dot is percent-encoded', 'wss://%2einternal:8443', ['a.internal']],
            ['an address that is no URL', 'a.internal', ['a.internal']],
            ['no address: a stream id without a valid lease', undefined, ['a.internal']]
        ] as const
    )('refuses %s', async (_name, address, names) => {
        expect(await verify(address, names)).toBe(false);
    });

    test('refuses a host that only the certificate\'s common name gives', async () => {
        // The test authority names its first host `host-1`, and every certificate after it in order.
        const named = createTestCertificateAuthority();
        try {
            const certificate = new X509Certificate(named.issue(['b.internal']).certificate);
            expect(certificate.subject).toBe('CN=host-1');
            const verifier = createReplicaLinkPeerVerifier(() => Promise.resolve('wss://host-1:8443'));

            expect(await verifier({ streamId: 'a', transport: { remoteAddress: undefined, certificate: certificate.raw.toString('base64') } })).toBe(false);
        }
        finally {
            named.remove();
        }
    });

    test('refuses a peer that showed no certificate', async () => {
        const verifier = createReplicaLinkPeerVerifier(() => Promise.resolve('wss://a.internal:8443'));

        expect(await verifier({ streamId: 'a', transport: { remoteAddress: undefined, certificate: undefined } })).toBe(false);
    });
});
