import { afterAll, describe, expect, test } from 'bun:test';
import { X509Certificate } from 'node:crypto';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createReplicaLinkPeerVerifier } from '@shared-server/rallar-system/replica-link/create-replica-link-peer-verifier.ts';
import { REPLICA_LINK_MAX_FRAME_BYTES } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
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
const SUBJECT = { protocolVersion: 2, dialerStreamId: 'a', acceptorStreamId: 'b', nonce: 'bm9uY2U=' };

const dialer = createReplicaLinkCertificateIdentity(hostA, Date.now);
/** An accepting end made while its own certificate is valid, whose clock a test then moves. */
const acceptorWithClock = () => {
    const clock = { epochMs: Date.now() };
    return { clock, identity: createReplicaLinkCertificateIdentity(hostB, () => clock.epochMs) };
};
const acceptor = createReplicaLinkCertificateIdentity(hostB, Date.now);
/** The largest certificate, in bytes of DER, whose base64 form fits one frame of 1,024 bytes with the frame's own 39. */
const MAX_CERTIFICATE_BYTES = 738;
const derBytesOf = (tls: ReplicaLinkTlsMaterial): number => new X509Certificate(tls.certificate).raw.length;

describe('a replica link identity made of a host\'s certificate', () => {
    test('proves itself to another host of the same authority, which reads the certificate\'s names', () => {
        expect(acceptor.check(SUBJECT, dialer.prove(SUBJECT))).toEqual({
            status: 'proven',
            certificateNames: ['10.0.0.1', 'a.internal']
        });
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
        const rogue = createReplicaLinkCertificateIdentity(otherAuthority.issue(['10.0.0.1']), Date.now);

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
        const other = createReplicaLinkCertificateIdentity(hostB, Date.now).prove(SUBJECT);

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
        const minted = createReplicaLinkCertificateIdentity(
            { ...authority.issueSignedBy(issuingHost, ['10.0.0.1']), certificateAuthority: issuingHost.certificate },
            Date.now
        );

        expect(acceptor.check(SUBJECT, minted.prove(SUBJECT))).toEqual({ status: 'refused', cause: 'wrong-authority' });
    });
});

describe('a process that checks its own replica link identity when it starts', () => {
    const identityOf = (tls: ReplicaLinkTlsMaterial, clockOffsetMs = 0) =>
        createReplicaLinkCertificateIdentity(tls, () => Date.now() + clockOffsetMs);

    test('the certificate that fits one frame is at most 738 bytes of DER, at a frame bound of 1,024', () => {
        expect(REPLICA_LINK_MAX_FRAME_BYTES).toBe(1_024);
        const frameOf = (bytes: number) =>
            JSON.stringify({ kind: 'certificate', certificate: Buffer.alloc(bytes).toString('base64') });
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
        expect(acceptor.check(SUBJECT, identityOf(host).prove(SUBJECT))).toEqual({
            status: 'proven',
            certificateNames: ['10.0.0.3']
        });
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
            ['an authority file', { ...hostA, certificateAuthority: 'not PEM' }, 'The replica link authority file holds no PEM certificate.']
        ] as const
    )('refuses to start with %s that is not PEM, and says which', (_name, tls, message) => {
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
        const onOld = createReplicaLinkCertificateIdentity({ ...oldHost, certificateAuthority }, Date.now);
        const onNew = createReplicaLinkCertificateIdentity({ ...newHost, certificateAuthority }, Date.now);

        expect(onNew.check(SUBJECT, onOld.prove(SUBJECT))).toEqual({ status: 'proven', certificateNames: ['10.0.0.1'] });
        expect(onOld.check(SUBJECT, onNew.prove(SUBJECT))).toEqual({ status: 'proven', certificateNames: ['10.0.0.2'] });
    });

    test('a host that trusts the new authority alone refuses a host of the old one', () => {
        const onOld = createReplicaLinkCertificateIdentity({ ...oldHost, certificateAuthority: both }, Date.now);
        const onNewAlone = createReplicaLinkCertificateIdentity(newHost, Date.now);

        expect(onNewAlone.check(SUBJECT, onOld.prove(SUBJECT))).toEqual({ status: 'refused', cause: 'wrong-authority' });
    });
});

describe('the verifier that holds a peer to the host its lease row names', () => {
    const verify = createReplicaLinkPeerVerifier((streamId) => Promise.resolve(streamId === 'a' ? 'wss://a.internal:8443' : undefined));
    const claimOf = (streamId: string, certificateNames: readonly string[]) => ({
        streamId,
        transport: { remoteAddress: undefined, certificateNames }
    });

    test('accepts a peer whose certificate names the host of its address', async () => {
        expect(await verify(claimOf('a', ['10.0.0.1', 'a.internal']))).toBe(true);
    });

    test('refuses a certificate that names another host, or none', async () => {
        expect(await verify(claimOf('a', ['b.internal']))).toBe(false);
        expect(await verify(claimOf('a', []))).toBe(false);
    });

    test('refuses a stream id that has no address: no valid lease', async () => {
        expect(await verify(claimOf('c', ['a.internal']))).toBe(false);
    });
});
