import { afterAll, describe, expect, test } from 'bun:test';

import { createReplicaLinkCertificateIdentity } from '@shared-server/rallar-system/replica-link/create-replica-link-certificate-identity.ts';
import { createReplicaLinkPeerVerifier } from '@shared-server/rallar-system/replica-link/create-replica-link-peer-verifier.ts';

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

const dialer = createReplicaLinkCertificateIdentity(hostA, () => now);
const acceptorAt = (epochMs: number) => createReplicaLinkCertificateIdentity(hostB, () => epochMs);
const acceptor = acceptorAt(now);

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
        const rogue = createReplicaLinkCertificateIdentity(otherAuthority.issue(['10.0.0.1']), () => now);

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
        const other = createReplicaLinkCertificateIdentity(hostB, () => now).prove(SUBJECT);

        expect(acceptor.check(SUBJECT, { certificate: other.certificate, signature: dialer.prove(SUBJECT).signature })).toEqual({
            status: 'refused',
            cause: 'bad-signature'
        });
    });

    test('refuses a certificate before its first day and after its last, by the clock it was given', () => {
        const credential = dialer.prove(SUBJECT);

        expect(acceptorAt(now - DAY_MS).check(SUBJECT, credential)).toEqual({ status: 'refused', cause: 'not-yet-valid' });
        expect(acceptorAt(now + 3 * DAY_MS).check(SUBJECT, credential)).toEqual({ status: 'refused', cause: 'expired' });
        expect(acceptorAt(now + DAY_MS).check(SUBJECT, credential).status).toBe('proven');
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
