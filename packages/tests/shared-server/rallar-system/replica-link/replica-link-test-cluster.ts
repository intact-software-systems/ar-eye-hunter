import { REPLICA_LINK_DEFAULT_TIMING } from '@shared-server/rallar-system/replica-link/replica-link-default-timing.ts';
import {
    REPLICA_LINK_PROTOCOL_VERSION,
    type ReplicaLinkReceivedDirectMessage,
    type ReplicaLinkReceivedNotice
} from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import type {
    ReplicaLinkIdentityPort,
    ReplicaLinkProofRefusal,
    ReplicaLinkProofSubject
} from '@shared-server/rallar-system/replica-link/replica-link-identity-port.ts';
import { ReplicaLinkService } from '@shared-server/rallar-system/replica-link/replica-link-service.ts';
import type { ReplicaLinkPeerClaim } from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';
import type { ReplicaLinkState } from '@shared-server/rallar-system/replica-link/replica-link-state.ts';
import { createManualTimers, type ManualTimers } from '../../../shared/resilience/manual-timers.ts';
import {
    createInMemoryReplicaLinkSockets,
    type InMemoryReplicaLinkSockets,
    type RawReplicaLinkEnd
} from './in-memory-replica-link-sockets.ts';

export const A = '00000000-0000-4000-8000-00000000000a';
export const B = '00000000-0000-4000-8000-00000000000b';
export const C = '00000000-0000-4000-8000-00000000000c';
export const STEP_MS = 50;
/** The in-memory network checks no certificate; the service only passes this on. */
export const TEST_TLS = { certificate: 'test certificate', privateKey: 'test key', certificateAuthority: 'test authority' };

export interface TestProcess {
    readonly streamId: string;
    readonly service: ReplicaLinkService;
    readonly timers: ManualTimers;
    readonly changes: ReplicaLinkState[];
    /** Every signal this process received over a link. */
    readonly signals: ReplicaLinkReceivedDirectMessage[];
    /** Every fast message this process received over a link. */
    readonly fastMessages: ReplicaLinkReceivedDirectMessage[];
    /** Every notice this process received over a link. */
    readonly notices: ReplicaLinkReceivedNotice[];
    /** The stream ids this process's verifier refuses. */
    readonly refused: Set<string>;
    /** Every claim this process's verifier was asked about. */
    readonly claims: ReplicaLinkPeerClaim[];
    /** Every proof this process refused, as the service reported it. */
    readonly proofRefusals: Array<{ readonly peerStreamId: string; readonly cause: ReplicaLinkProofRefusal; }>;
    /** Replaces the verifier's answer; by default it accepts every stream id not in `refused`. */
    verify: ((claim: ReplicaLinkPeerClaim) => Promise<boolean>) | undefined;
    /** The value the process's random source returns next. */
    random: number;
}

export interface TestCluster {
    readonly sockets: InMemoryReplicaLinkSockets;
    readonly processes: TestProcess[];
    readonly frozen: Set<TestProcess>;
}

export const addressOf = (streamId: string): string => `link://${streamId}`;

export function createCluster(): TestCluster {
    return { sockets: createInMemoryReplicaLinkSockets(), processes: [], frozen: new Set() };
}

export function addProcess(cluster: TestCluster, streamId: string): TestProcess {
    const timers = createManualTimers(cluster.processes[0]?.timers.nowMs() ?? 0);
    const process: TestProcess = {
        streamId,
        timers,
        changes: [],
        signals: [],
        fastMessages: [],
        notices: [],
        refused: new Set<string>(),
        claims: [],
        proofRefusals: [],
        verify: undefined,
        random: 1,
        service: new ReplicaLinkService(
            { streamId, listen: { hostname: addressOf(streamId), port: 0 }, tls: TEST_TLS, timing: REPLICA_LINK_DEFAULT_TIMING },
            {
                sockets: cluster.sockets.portAt(addressOf(streamId)),
                identity: createTestIdentity(streamId),
                timers,
                random: () => process.random,
                verifyPeer: (claim) => {
                    process.claims.push(claim);
                    return process.verify?.(claim) ?? Promise.resolve(!process.refused.has(claim.streamId));
                },
                onProofRefused: (refusal) => {
                    process.proofRefusals.push(refusal);
                },
                onLinkStateChanged: (state) => {
                    process.changes.push(state);
                }
            }
        )
    };
    process.service.onDirectMessageDo('signal', (signal) => {
        process.signals.push(signal);
    });
    process.service.onDirectMessageDo('fast', (message) => {
        process.fastMessages.push(message);
    });
    process.service.onNoticeDo((notice) => {
        process.notices.push(notice);
    });
    cluster.processes.push(process);
    return process;
}

/** Starts every process and tells each about all the others, in the order given. */
export async function startAll(cluster: TestCluster): Promise<void> {
    for (const process of cluster.processes) {
        await process.service.start();
        process.service.setPeers(peersOf(cluster, process));
    }
    await cluster.sockets.settle();
}

export function peersOf(cluster: TestCluster, process: TestProcess): ReplicaLinkService.Peer[] {
    return cluster.processes
        .filter((other) => other !== process)
        .map((other) => ({ streamId: other.streamId, address: addressOf(other.streamId) }));
}

/** Moves every process that is not frozen `byMs` ahead in small steps, delivering what each step sends. */
export async function advance(cluster: TestCluster, byMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < byMs; elapsedMs += STEP_MS) {
        for (const process of cluster.processes) {
            if (!cluster.frozen.has(process)) {
                await process.timers.advance(STEP_MS);
            }
        }
        await cluster.sockets.settle();
    }
}

export function freeze(cluster: TestCluster, process: TestProcess): void {
    cluster.frozen.add(process);
    cluster.sockets.freeze(addressOf(process.streamId));
}

export async function resume(cluster: TestCluster, process: TestProcess): Promise<void> {
    cluster.frozen.delete(process);
    cluster.sockets.resume(addressOf(process.streamId));
    await process.timers.advanceTo(cluster.processes.find((other) => other !== process)!.timers.nowMs());
    await cluster.sockets.settle();
}

export function linkTo(process: TestProcess, peerStreamId: string): Pick<ReplicaLinkState, 'status'> & { reason?: string; } {
    const state = process.service.getLinkStates().find((link) => link.peerStreamId === peerStreamId);
    if (state === undefined) {
        throw new Error(`${process.streamId} has no link to ${peerStreamId}`);
    }
    return state.status === 'up' ? { status: 'up' } : { status: 'down', reason: state.reason };
}

export async function startPair(): Promise<{ cluster: TestCluster; a: TestProcess; b: TestProcess; }> {
    const cluster = createCluster();
    const a = addProcess(cluster, A);
    const b = addProcess(cluster, B);
    await startAll(cluster);
    return { cluster, a, b };
}

/** One process, started and told about `peerStreamId`, which is not a process of the cluster. */
export async function startAlone(streamId: string, peerStreamId: string): Promise<{ cluster: TestCluster; process: TestProcess; }> {
    const cluster = createCluster();
    return { cluster, ...(await startAloneIn(cluster, streamId, peerStreamId)) };
}

export async function startAloneIn(cluster: TestCluster, streamId: string, peerStreamId: string): Promise<{ process: TestProcess; }> {
    const process = addProcess(cluster, streamId);
    await process.service.start();
    process.service.setPeers([{ streamId: peerStreamId, address: addressOf(peerStreamId) }]);
    await cluster.sockets.settle();
    return { process };
}

export function hello(streamId: string, peerStreamId: string, protocolVersion = REPLICA_LINK_PROTOCOL_VERSION): string {
    return JSON.stringify({ kind: 'hello', protocolVersion, streamId, peerStreamId });
}

/** What the test identity signs: readable, so a test can say what a proof was made for. */
export function signatureOf(subject: ReplicaLinkProofSubject, signer: string): string {
    const { protocolVersion, dialerStreamId, acceptorStreamId, nonce } = subject;
    return `${signer} signs ${protocolVersion} ${dialerStreamId} ${acceptorStreamId} ${nonce}`;
}

export const certificateOf = (streamId: string): string => `certificate of ${streamId}`;
/** A certificate the test identity refuses as past its last day, whatever signed with it. */
export const EXPIRED_CERTIFICATE = 'expired certificate';

/**
 * An identity without cryptography: a process's certificate names its stream id, and a signature is the text of
 * what it signs. The check is as strict as the real one about what must match.
 */
export function createTestIdentity(streamId: string): ReplicaLinkIdentityPort {
    let nonces = 0;
    return {
        createNonce: () => `nonce ${nonces += 1} of ${streamId}`,
        prove: (subject) => ({ certificate: certificateOf(streamId), signature: signatureOf(subject, streamId) }),
        check: (subject, credential) => {
            const signer = credential.certificate.replace('certificate of ', '');
            if (credential.certificate === EXPIRED_CERTIFICATE) {
                return { status: 'refused', cause: 'expired' };
            }
            return credential.certificate === certificateOf(signer) &&
                    credential.signature === signatureOf(subject, signer)
                ? { status: 'proven' }
                : { status: 'refused', cause: 'bad-signature' };
        }
    };
}

export const certificateFrame = (certificate: string): string => JSON.stringify({ kind: 'certificate', certificate });
export const proofFrame = (signature: string): string => JSON.stringify({ kind: 'proof', signature });

/** The nonce of the last challenge `raw` received. */
export function challengeOf(raw: RawReplicaLinkEnd): string {
    const challenge = raw.texts.map((text) => JSON.parse(text)).findLast((frame) => frame.kind === 'challenge');
    if (challenge === undefined) {
        throw new Error('no challenge was received');
    }
    return challenge.nonce;
}

/**
 * Speaks the dialing end's half of a handshake as `streamId` over a raw connection: the hello, then, for the
 * challenge that answers it, the certificate and the proof. What the last two cause is not yet delivered.
 */
export async function claim(cluster: TestCluster, raw: RawReplicaLinkEnd, streamId: string, peerStreamId: string): Promise<void> {
    raw.socket.send(hello(streamId, peerStreamId));
    await cluster.sockets.settle();
    const subject = { protocolVersion: REPLICA_LINK_PROTOCOL_VERSION, dialerStreamId: streamId, acceptorStreamId: peerStreamId, nonce: challengeOf(raw) };
    raw.socket.send(certificateFrame(certificateOf(streamId)));
    raw.socket.send(proofFrame(signatureOf(subject, streamId)));
}

export interface Deferred<Value> {
    readonly promise: Promise<Value>;
    resolve(value: Value): void;
    reject(reason: Error): void;
}

export function defer<Value>(): Deferred<Value> {
    let resolve: (value: Value) => void = () => {};
    let reject: (reason: Error) => void = () => {};
    const promise = new Promise<Value>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
}

/** A verifier that accepts after `delayMs` on the process's own clock. */
export function acceptAfter(process: TestProcess, delayMs: number): () => Promise<boolean> {
    return () => new Promise((resolve) => process.timers.schedule(() => resolve(true), delayMs));
}

/**
 * The times, on `process`'s clock, at which it dialed, over `untilMs`. `betweenSteps` runs after each delivery,
 * for a test that answers the dials itself.
 */
export async function recordDialTimes(
    cluster: TestCluster,
    process: TestProcess,
    untilMs: number,
    betweenSteps: () => Promise<void> = () => Promise.resolve()
): Promise<number[]> {
    const dialTimes: number[] = [];
    const startMs = process.timers.nowMs();
    for (let elapsedMs = 0; elapsedMs <= untilMs; elapsedMs += STEP_MS) {
        await cluster.sockets.settle();
        await betweenSteps();
        while (dialTimes.length < cluster.sockets.dials.length) {
            dialTimes.push(process.timers.nowMs() - startMs);
        }
        await process.timers.advance(STEP_MS);
    }
    return dialTimes;
}
