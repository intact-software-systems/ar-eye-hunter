import { describe, expect, it } from 'vitest';

import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import { REPLICA_LINK_MAX_FRAME_BYTES, REPLICA_LINK_PROTOCOL_VERSION } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import {
    A,
    addressOf,
    advance,
    B,
    C,
    certificateFrame,
    certificateOf,
    challengeOf,
    createCluster,
    EXPIRED_CERTIFICATE,
    hello,
    linkTo,
    proofFrame,
    signatureOf,
    startAlone,
    startAloneIn
} from './replica-link-test-cluster.ts';

const NONE = { busy: 0, silent: 0, 'hello-refused': 0, 'unknown-peer': 0, 'proof-refused': 0, 'verifier-refused': 0, 'out-of-turn': 0, 'frame-too-large': 0 };
const REFUSED = 4401;
const SILENT = 4408;

/** B accepts; a raw connection speaks as the dialing end A, up to and including its hello. */
async function startChallenged() {
    const { cluster, process: b } = await startAlone(B, A);
    const raw = cluster.sockets.dialRaw(addressOf(B));
    await cluster.sockets.settle();
    raw.socket.send(hello(A, B));
    await cluster.sockets.settle();
    const subject = { protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, dialerStreamId: A, acceptorStreamId: B, nonce: challengeOf(raw) };
    return { cluster, b, raw, subject };
}

describe('the proof the accepting end of a replica link asks of the dialing end', () => {
    it('answers a hello with a challenge alone: no hello of its own, no verifier, no link yet', async () => {
        const { b, raw } = await startChallenged();

        expect(raw.texts.map((text) => JSON.parse(text))).toEqual([{ kind: 'challenge', nonce: 'nonce 1 of ' + B }]);
        expect(b.claims).toEqual([]);
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'not-connected' });
    });

    it('admits the peer whose certificate and proof match the challenge, and tells the verifier the certificate\'s names', async () => {
        const { cluster, b, raw, subject } = await startChallenged();
        raw.socket.send(certificateFrame(certificateOf(A)));
        raw.socket.send(proofFrame(signatureOf(subject, A)));
        await cluster.sockets.settle();

        expect(linkTo(b, A)).toEqual({ status: 'up' });
        expect(b.claims).toEqual([{ streamId: A, transport: { remoteAddress: 'link://raw', certificate: certificateOf(A) } }]);
        expect(b.service.getRefusalCounts()).toEqual(NONE);
    });

    it('challenges every connection with a nonce of its own', async () => {
        const { cluster, raw } = await startChallenged();
        const next = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        next.socket.send(hello(A, B));
        await cluster.sockets.settle();

        expect(challengeOf(next)).not.toBe(challengeOf(raw));
    });

    it.each([
        [
            'a proof made for another connection\'s challenge',
            (subject: Subject) => [certificateOf(A), signatureOf({ ...subject, nonce: 'nonce 0 of ' + B }, A)]
        ],
        ['a proof made as another dialing process', (subject: Subject) => [certificateOf(A), signatureOf({ ...subject, dialerStreamId: C }, A)]],
        ['a proof made for another accepting process', (subject: Subject) => [certificateOf(A), signatureOf({ ...subject, acceptorStreamId: C }, A)]],
        ['a proof made for another protocol version', (subject: Subject) => [certificateOf(A), signatureOf({ ...subject, protocolVersion: 1 }, A)]],
        ['a certificate whose key did not sign the proof', (subject: Subject) => [certificateOf(C), signatureOf(subject, A)]]
    ])('refuses %s, and counts it', async (_name, toCredential) => {
        const { cluster, b, raw, subject } = await startChallenged();
        const [certificate, signature] = toCredential(subject);
        raw.socket.send(certificateFrame(certificate!));
        raw.socket.send(proofFrame(signature!));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REFUSED);
        expect(b.claims).toEqual([]);
        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'identity-refused' });
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'proof-refused': 1 });
    });

    it.each([
        ['the proof before the certificate', [proofFrame('x')]],
        ['a second hello instead of the certificate', [hello(A, B)]],
        ['a second certificate instead of the proof', [certificateFrame(certificateOf(A)), certificateFrame(certificateOf(A))]],
        ['a ping before the proof', [certificateFrame(certificateOf(A)), JSON.stringify({ kind: 'ping', sentAtMs: 0 })]]
    ])('refuses %s as out of turn', async (_name, frames) => {
        const { cluster, b, raw } = await startChallenged();
        frames.forEach((frame) => raw.socket.send(frame));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REFUSED);
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'out-of-turn': 1 });
    });

    it.each([
        ['a certificate frame', [certificateFrame('c'.repeat(REPLICA_LINK_MAX_FRAME_BYTES))]],
        ['a proof frame', [certificateFrame(certificateOf(A)), proofFrame('p'.repeat(REPLICA_LINK_MAX_FRAME_BYTES))]]
    ])('refuses %s over the frame bound, and counts it as too large', async (_name, frames) => {
        const { cluster, b, raw } = await startChallenged();
        frames.forEach((frame) => raw.socket.send(frame));
        await cluster.sockets.settle();

        expect(raw.closeCode()).toBe(REFUSED);
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'frame-too-large': 1 });
    });

    it('says once per refused proof whose it was and what was wrong with it, and counts it by that cause', async () => {
        const NO_PROOF_REFUSALS = { 'not-a-certificate': 0, 'wrong-authority': 0, 'not-yet-valid': 0, expired: 0, 'bad-signature': 0 };
        const { cluster, b, raw, subject } = await startChallenged();
        expect(b.service.getProofRefusalCounts()).toEqual(NO_PROOF_REFUSALS);
        raw.socket.send(certificateFrame(EXPIRED_CERTIFICATE));
        raw.socket.send(proofFrame(signatureOf(subject, A)));
        await cluster.sockets.settle();
        const next = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        next.socket.send(hello(A, B));
        await cluster.sockets.settle();
        next.socket.send(certificateFrame(certificateOf(A)));
        next.socket.send(proofFrame(signatureOf(subject, A)));
        await cluster.sockets.settle();

        expect(b.proofRefusals).toEqual([{ peerStreamId: A, cause: 'expired' }, { peerStreamId: A, cause: 'bad-signature' }]);
        expect(b.service.getProofRefusalCounts()).toEqual({ ...NO_PROOF_REFUSALS, expired: 1, 'bad-signature': 1 });
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'proof-refused': 2 });
    });

    it('reports no refused proof when the verifier, not the proof, refuses the peer', async () => {
        const { cluster, b, raw, subject } = await startChallenged();
        b.refused.add(A);
        raw.socket.send(certificateFrame(certificateOf(A)));
        raw.socket.send(proofFrame(signatureOf(subject, A)));
        await cluster.sockets.settle();

        expect(b.proofRefusals).toEqual([]);
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'verifier-refused': 1 });
    });

    it('counts as too large a connection the transport closed for a frame over the bound', async () => {
        const { cluster, b, raw } = await startChallenged();
        raw.socket.close(1009, '');
        await cluster.sockets.settle();

        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'frame-too-large': 1 });
    });

    it('does not count as a refusal a link that was up when the transport closed it for a frame over the bound', async () => {
        const { cluster, b, raw, subject } = await startChallenged();
        raw.socket.send(certificateFrame(certificateOf(A)));
        raw.socket.send(proofFrame(signatureOf(subject, A)));
        await cluster.sockets.settle();
        raw.socket.close(1009, '');
        await cluster.sockets.settle();

        expect(linkTo(b, A)).toEqual({ status: 'down', reason: 'closed-by-peer' });
        expect(b.service.getRefusalCounts()).toEqual(NONE);
    });

    it.each([
        ['nothing after the hello', []],
        ['the certificate and never the proof', [certificateFrame(certificateOf(A))]]
    ])('closes as silent a connection that sends %s, at the heartbeat timeout counted from its opening', async (_name, frames) => {
        const { cluster, b, raw } = await startChallenged();
        frames.forEach((frame) => raw.socket.send(frame));
        await advance(cluster, REPLICA_LINK_DEFAULT_TIMING.heartbeatTimeoutMs - 50);
        expect(raw.closeCode()).toBeUndefined();
        await advance(cluster, 50);

        expect(raw.closeCode()).toBe(SILENT);
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, silent: 1 });
    });

    it('sends no challenge to a stream id it was not told about', async () => {
        const { cluster, process: b } = await startAlone(B, A);
        const raw = cluster.sockets.dialRaw(addressOf(B));
        await cluster.sockets.settle();
        raw.socket.send(hello('0', B));
        await cluster.sockets.settle();

        expect(raw.texts).toEqual([]);
        expect(b.service.getRefusalCounts()).toEqual({ ...NONE, 'unknown-peer': 1 });
    });
});

type Subject = Parameters<typeof signatureOf>[0];

describe('the proof the dialing end of a replica link gives', () => {
    it('answers a challenge with its certificate, then a signature over the version, both stream ids and the nonce', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(JSON.stringify({ kind: 'challenge', nonce: 'n' }));
        await cluster.sockets.settle();

        expect(accepted[0]!.texts.map((text) => JSON.parse(text))).toEqual([
            { kind: 'hello', protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, streamId: A, peerStreamId: B },
            { kind: 'certificate', certificate: certificateOf(A) },
            {
                kind: 'proof',
                signature: signatureOf({ protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, dialerStreamId: A, acceptorStreamId: B, nonce: 'n' }, A)
            }
        ]);
    });

    it('signs one challenge on a connection, and ends the connection on a second as out of turn', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        accepted[0]!.socket.send(JSON.stringify({ kind: 'challenge', nonce: 'n' }));
        await cluster.sockets.settle();
        accepted[0]!.socket.send(JSON.stringify({ kind: 'challenge', nonce: 'm' }));
        await cluster.sockets.settle();

        expect(accepted[0]!.texts.map((text) => JSON.parse(text).kind)).toEqual(['hello', 'certificate', 'proof']);
        expect(accepted[0]!.closeCode()).toBe(REFUSED);
        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'protocol-error' });
    });

    it('is up after the accepting end\'s hello, and takes a challenge then as a frame out of turn', async () => {
        const cluster = createCluster();
        const accepted = cluster.sockets.listenRaw(addressOf(B));
        const { process: a } = await startAloneIn(cluster, A, B);
        await claimAnswered(accepted[0]!);
        await cluster.sockets.settle();
        expect(linkTo(a, B)).toEqual({ status: 'up' });

        accepted[0]!.socket.send(JSON.stringify({ kind: 'challenge', nonce: 'again' }));
        await cluster.sockets.settle();

        expect(linkTo(a, B)).toEqual({ status: 'down', reason: 'protocol-error' });
    });

    it('two processes link through the whole exchange', async () => {
        const cluster = createCluster();
        const { process: b } = await startAloneIn(cluster, B, A);
        const { process: a } = await startAloneIn(cluster, A, B);
        await cluster.sockets.settle();

        expect([linkTo(a, B), linkTo(b, A)]).toEqual([{ status: 'up' }, { status: 'up' }]);
    });
});

async function claimAnswered(accepted: { socket: { send(text: string): void; }; }): Promise<void> {
    accepted.socket.send(JSON.stringify({ kind: 'challenge', nonce: 'n' }));
    accepted.socket.send(hello(B, A));
}
