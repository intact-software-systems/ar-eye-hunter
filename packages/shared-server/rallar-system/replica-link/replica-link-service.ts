import type { Timers } from '@shared/resilience/timers.ts';

import {
    decodeReplicaLinkFrame,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_PROTOCOL_VERSION
} from './replica-link-frame.ts';
import type {
    ReplicaLinkListener,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkSocketPort,
    ReplicaLinkTlsMaterial
} from './replica-link-socket-port.ts';
import type { ReplicaLinkState, ReplicaLinkTiming } from './replica-link-state.ts';
import { ReplicaLink } from './replica-link.ts';
import { resolveReplicaLinkDialer } from './resolve-replica-link-dialer.ts';

export namespace ReplicaLinkService {
    export interface Config {
        /** This process's incarnation: the id of its topology delivery stream. */
        readonly streamId: string;
        readonly listen: {
            readonly hostname: string;
            readonly port: number;
        };
        /** Absent, the links are plain connections. */
        readonly tls: ReplicaLinkTlsMaterial | undefined;
        readonly timing: ReplicaLinkTiming;
    }

    export interface Dependencies {
        readonly sockets: ReplicaLinkSocketPort;
        readonly timers: Timers;
        /** A number in [0, 1); see `ReplicaLink.Dependencies`. */
        readonly random: () => number;
        /** Whether the process with this stream id may hold a link; asked on both ends of every handshake. */
        readonly verifyPeer: (peerStreamId: string) => Promise<boolean>;
        /** Called once per change of a link's status or of the reason it is down. */
        readonly onLinkStateChanged: (state: ReplicaLinkState) => void;
    }

    export interface Peer {
        readonly streamId: string;
        /** Where the peer's link listener is reached, in the form the socket port dials. */
        readonly address: string;
    }
}

/**
 * This process's links to the other API processes: one per peer, carrying a handshake and heartbeats and nothing
 * else. It listens for the peers that dial it, dials the others, and says which links are up.
 */
export class ReplicaLinkService {
    private readonly config: ReplicaLinkService.Config;
    private readonly dependencies: ReplicaLinkService.Dependencies;
    private readonly links = new Map<string, ReplicaLink>();
    /** Accepted connections whose hello has not been admitted or refused yet, each with its timeout's cancel. */
    private readonly unadmitted = new Map<ReplicaLinkSocket, () => void>();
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
            onSocket: (socket) => this.awaitHello(socket)
        });
    }

    /** Replaces the peers: a new one gets its link, and the link to one no longer named is closed and forgotten. */
    setPeers(peers: readonly ReplicaLinkService.Peer[]): void {
        const named = new Set(peers.map((peer) => peer.streamId));
        for (const [peerStreamId, link] of this.links) {
            if (!named.has(peerStreamId)) {
                link.stop();
                this.links.delete(peerStreamId);
            }
        }
        for (const peer of peers) {
            if (!this.links.has(peer.streamId) && peer.streamId !== this.config.streamId && !this.stopped) {
                this.links.set(peer.streamId, this.startLink(peer));
            }
        }
    }

    getLinkStates(): readonly ReplicaLinkState[] {
        return [...this.links.values()].map((link) => link.getState());
    }

    /** Closes every link and connection and stops listening; the links stay readable as stopped. */
    async stop(): Promise<void> {
        this.stopped = true;
        for (const [socket, cancelTimeout] of this.unadmitted) {
            cancelTimeout();
            socket.close(REPLICA_LINK_CLOSE.stopped, '');
        }
        this.unadmitted.clear();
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
    private awaitHello(socket: ReplicaLinkSocket): ReplicaLinkSocketEvents {
        let admitted: ReplicaLinkSocketEvents | undefined;
        const cancelTimeout = this.dependencies.timers.schedule(() => {
            this.unadmitted.delete(socket);
            socket.close(REPLICA_LINK_CLOSE.silent, '');
        }, this.config.timing.heartbeatTimeoutMs);
        this.unadmitted.set(socket, cancelTimeout);
        return {
            onText: (text) => {
                if (admitted !== undefined) {
                    admitted.onText(text);
                }
                else if (this.unadmitted.delete(socket)) {
                    cancelTimeout();
                    void this.admit(socket, text).then((events) => {
                        admitted = events;
                    });
                }
            },
            onClose: (code) => {
                cancelTimeout();
                this.unadmitted.delete(socket);
                admitted?.onClose(code);
            }
        };
    }

    /**
     * Admits a hello that names this process as its target, comes from a peer this process was told about and is
     * the dialing end of, and whose sender the verifier accepts. Anything else closes the connection as refused.
     */
    private async admit(socket: ReplicaLinkSocket, text: string): Promise<ReplicaLinkSocketEvents | undefined> {
        const hello = decodeReplicaLinkFrame(text);
        const peerStreamId = hello?.kind === 'hello' &&
                hello.protocolVersion === REPLICA_LINK_PROTOCOL_VERSION &&
                hello.peerStreamId === this.config.streamId &&
                resolveReplicaLinkDialer(this.config.streamId, hello.streamId) === hello.streamId
            ? hello.streamId
            : undefined;
        const accepted = peerStreamId !== undefined &&
            this.links.has(peerStreamId) &&
            await this.dependencies.verifyPeer(peerStreamId);
        const link = peerStreamId === undefined ? undefined : this.links.get(peerStreamId);
        if (accepted && link !== undefined && !this.stopped) {
            return link.acceptSocket(socket);
        }
        socket.close(REPLICA_LINK_CLOSE.refused, '');
        link?.refuse();
        return undefined;
    }
}
