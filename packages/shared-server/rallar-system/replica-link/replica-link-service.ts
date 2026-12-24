import type { Timers } from '@shared/resilience/timers.ts';

import {
    decodeReplicaLinkFrame,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_MAX_FRAME_BYTES,
    REPLICA_LINK_PROTOCOL_VERSION
} from './replica-link-frame.ts';
import type {
    ReplicaLinkListener,
    ReplicaLinkPeerClaim,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkSocketPort,
    ReplicaLinkTlsMaterial,
    ReplicaLinkTransportIdentity
} from './replica-link-socket-port.ts';
import type { ReplicaLinkState, ReplicaLinkTiming } from './replica-link-state.ts';
import { ReplicaLink } from './replica-link.ts';
import { resolveReplicaLinkDialer } from './resolve-replica-link-dialer.ts';

/**
 * How many accepted connections may wait for their hello or their verifier at once; one more is closed as busy.
 * A process has one inbound link per peer that dials it, and a peer opens its next connection only after the
 * last one ended, so 16 is room for a fleet several times today's three processes and still bounds what
 * anything that reaches the port can hold open.
 */
export const REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS = 16;

/**
 * Why this end closed an inbound connection that never became a link. A peer that closed its own connection, and
 * a connection closed because the service stopped, are not refusals. A connection TLS refused never reaches the
 * service and is not counted here.
 */
export type ReplicaLinkRefusalCause =
    /** More connections were waiting to be admitted than the bound allows. */
    | 'busy'
    /** No hello, or no answer of the verifier, within the heartbeat timeout. */
    | 'silent'
    /** The first frame was over the size bound or not a hello of this version for this process from its dialing end. */
    | 'hello-refused'
    /** The hello claimed a stream id this process was not told about: with peers read from lease rows, one without a valid lease. */
    | 'unknown-peer'
    /** The verifier refused the claim, or failed. */
    | 'verifier-refused'
    /** A frame arrived while the verifier was asked. */
    | 'out-of-turn';

export namespace ReplicaLinkService {
    export interface Config {
        /** This process's incarnation: the id of its topology delivery stream. */
        readonly streamId: string;
        readonly listen: {
            readonly hostname: string;
            readonly port: number;
        };
        readonly tls: ReplicaLinkTlsMaterial;
        readonly timing: ReplicaLinkTiming;
    }

    export interface Dependencies {
        readonly sockets: ReplicaLinkSocketPort;
        /** Elapsed timers; see `ReplicaLinkState`. */
        readonly timers: Timers;
        /** A number in [0, 1); see `ReplicaLink.Dependencies`. */
        readonly random: () => number;
        /**
         * Whether the peer that claims this stream id may hold a link; asked on both ends of every handshake, and
         * only for a stream id this process was told about. A rejection counts as a refusal.
         */
        readonly verifyPeer: (claim: ReplicaLinkPeerClaim) => Promise<boolean>;
        /** Called once per change of a link's status or of the reason it is down. */
        readonly onLinkStateChanged: (state: ReplicaLinkState) => void;
    }

    export interface Peer {
        readonly streamId: string;
        /** Where the peer's link listener is reached, in the form the socket port dials. */
        readonly address: string;
    }
}

/** An accepted connection on its way to a link: its hello has not come, or the verifier has not answered. */
interface UnadmittedConnection {
    phase: 'awaiting-hello' | 'verifying' | 'admitted' | 'closed';
    /** The link's events, once admitted. */
    events: ReplicaLinkSocketEvents | undefined;
    readonly cancelTimeout: () => void;
}

/**
 * This process's links to the other API processes: one per peer, carrying a handshake and heartbeats and nothing
 * else. It listens for the peers that dial it, dials the others, and says which links are up.
 */
export class ReplicaLinkService {
    private readonly config: ReplicaLinkService.Config;
    private readonly dependencies: ReplicaLinkService.Dependencies;
    private readonly links = new Map<string, ReplicaLink>();
    private readonly unadmitted = new Map<ReplicaLinkSocket, UnadmittedConnection>();
    private readonly refusalCounts: Record<ReplicaLinkRefusalCause, number> = {
        busy: 0,
        silent: 0,
        'hello-refused': 0,
        'unknown-peer': 0,
        'verifier-refused': 0,
        'out-of-turn': 0
    };
    private listener: ReplicaLinkListener | undefined;
    private stopped = false;

    constructor(config: ReplicaLinkService.Config, dependencies: ReplicaLinkService.Dependencies) {
        this.config = config;
        this.dependencies = dependencies;
    }

    async start(): Promise<void> {
        this.listener = await this.dependencies.sockets.listen({
            hostname: this.config.listen.hostname,
            port: this.config.listen.port,
            tls: this.config.tls,
            maxFrameBytes: REPLICA_LINK_MAX_FRAME_BYTES,
            onSocket: (socket, identity) => this.awaitHello(socket, identity)
        });
    }

    /**
     * Replaces the peers: a new one gets its link, the link to one no longer named is closed and forgotten, and
     * one named with another address gets a new link to that address. This process's own id is never a peer. A
     * stopped service keeps what it has.
     */
    setPeers(peers: readonly ReplicaLinkService.Peer[]): void {
        if (this.stopped) {
            return;
        }
        const addresses = new Map(peers.map((peer) => [peer.streamId, peer.address]));
        for (const [peerStreamId, link] of this.links) {
            if (addresses.get(peerStreamId) !== link.peerAddress) {
                link.stop();
                this.links.delete(peerStreamId);
            }
        }
        for (const peer of peers) {
            if (!this.links.has(peer.streamId) && peer.streamId !== this.config.streamId) {
                this.links.set(peer.streamId, this.startLink(peer));
            }
        }
    }

    getLinkStates(): readonly ReplicaLinkState[] {
        return [...this.links.values()].map((link) => link.getState());
    }

    /** How many inbound connections this service refused since it started, by cause. */
    getRefusalCounts(): Readonly<Record<ReplicaLinkRefusalCause, number>> {
        return { ...this.refusalCounts };
    }

    /** Closes every link and connection and stops listening; the links stay readable as stopped. */
    async stop(): Promise<void> {
        this.stopped = true;
        for (const socket of [...this.unadmitted.keys()]) {
            this.endUnadmitted(socket, REPLICA_LINK_CLOSE.stopped);
        }
        for (const link of this.links.values()) {
            link.stop();
        }
        await this.listener?.stop();
        this.listener = undefined;
    }

    private startLink(peer: ReplicaLinkService.Peer): ReplicaLink {
        const link = new ReplicaLink(
            {
                ownStreamId: this.config.streamId,
                peerStreamId: peer.streamId,
                peerAddress: peer.address,
                tls: this.config.tls,
                timing: this.config.timing
            },
            {
                dial: (input) => this.dependencies.sockets.dial(input),
                timers: this.dependencies.timers,
                random: this.dependencies.random,
                verifyPeer: this.dependencies.verifyPeer,
                onStateChanged: this.dependencies.onLinkStateChanged
            }
        );
        link.start();
        return link;
    }

    /** An accepted connection belongs to no link until its first frame is a hello this end admits. */
    private awaitHello(socket: ReplicaLinkSocket, identity: ReplicaLinkTransportIdentity): ReplicaLinkSocketEvents {
        if (this.stopped || this.unadmitted.size >= REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS) {
            this.refusalCounts.busy += this.stopped ? 0 : 1;
            socket.close(this.stopped ? REPLICA_LINK_CLOSE.stopped : REPLICA_LINK_CLOSE.busy, '');
            return { onText: () => {}, onClose: () => {} };
        }
        const connection: UnadmittedConnection = {
            phase: 'awaiting-hello',
            events: undefined,
            cancelTimeout: this.dependencies.timers.schedule(
                () => this.refuseUnadmitted(socket, 'silent'),
                this.config.timing.heartbeatTimeoutMs
            )
        };
        this.unadmitted.set(socket, connection);
        return {
            onText: (text) => this.readUnadmitted(socket, connection, identity, text),
            onClose: (code) => {
                connection.events?.onClose(code);
                this.endUnadmitted(socket, undefined);
            }
        };
    }

    /** The first frame goes to `admit`; anything sent before the verifier has answered is out of turn. */
    private readUnadmitted(
        socket: ReplicaLinkSocket,
        connection: UnadmittedConnection,
        identity: ReplicaLinkTransportIdentity,
        text: string
    ): void {
        if (connection.phase === 'admitted') {
            connection.events?.onText(text);
        }
        else if (connection.phase === 'awaiting-hello') {
            connection.phase = 'verifying';
            void this.admit(socket, connection, identity, text);
        }
        else {
            this.refuseUnadmitted(socket, 'out-of-turn');
        }
    }

    /**
     * Admits a hello that names this process as its target, comes from a peer this process was told about and is
     * the dialing end of, and whose claim the verifier accepts. Anything else closes the connection as refused.
     * The connection may have closed, timed out or been stopped while the verifier was asked; it is then left.
     */
    private async admit(
        socket: ReplicaLinkSocket,
        connection: UnadmittedConnection,
        identity: ReplicaLinkTransportIdentity,
        text: string
    ): Promise<void> {
        const peerStreamId = this.readDialerStreamId(text);
        const link = peerStreamId === undefined ? undefined : this.links.get(peerStreamId);
        const accepted = peerStreamId !== undefined && link !== undefined &&
            await this.dependencies.verifyPeer({ streamId: peerStreamId, transport: identity }).catch(() => false);
        if (connection.phase !== 'verifying') {
            return;
        }
        if (accepted && link !== undefined && this.links.get(peerStreamId ?? '') === link) {
            connection.cancelTimeout();
            this.unadmitted.delete(socket);
            connection.phase = 'admitted';
            connection.events = link.acceptSocket(socket);
            return;
        }
        this.refuseUnadmitted(socket, toAdmissionRefusal(peerStreamId, link));
        link?.refuse();
    }

    /** The sender of a hello that is within the frame bound, of this protocol version, for this process, from the end that dials. */
    private readDialerStreamId(text: string): string | undefined {
        const hello = text.length > REPLICA_LINK_MAX_FRAME_BYTES ? undefined : decodeReplicaLinkFrame(text);
        return hello?.kind === 'hello' &&
                hello.protocolVersion === REPLICA_LINK_PROTOCOL_VERSION &&
                hello.peerStreamId === this.config.streamId &&
                resolveReplicaLinkDialer(this.config.streamId, hello.streamId) === hello.streamId
            ? hello.streamId
            : undefined;
    }

    private refuseUnadmitted(socket: ReplicaLinkSocket, cause: ReplicaLinkRefusalCause): void {
        if (this.unadmitted.has(socket)) {
            this.refusalCounts[cause] += 1;
            this.endUnadmitted(socket, cause === 'silent' ? REPLICA_LINK_CLOSE.silent : REPLICA_LINK_CLOSE.refused);
        }
    }

    /** Forgets a connection that is not a link's, closing it when a code is given. */
    private endUnadmitted(socket: ReplicaLinkSocket, closeCode: number | undefined): void {
        const connection = this.unadmitted.get(socket);
        if (connection === undefined) {
            return;
        }
        connection.cancelTimeout();
        connection.phase = 'closed';
        this.unadmitted.delete(socket);
        if (closeCode !== undefined) {
            socket.close(closeCode, '');
        }
    }
}

function toAdmissionRefusal(peerStreamId: string | undefined, link: ReplicaLink | undefined): ReplicaLinkRefusalCause {
    if (peerStreamId === undefined) {
        return 'hello-refused';
    }
    return link === undefined ? 'unknown-peer' : 'verifier-refused';
}
