import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';

import type { NetworkImpairmentDatagramRelay } from '../network-impairment-datagram-relay.ts';
import type { RelayedPeerConnectionRequest } from './install-relayed-peer-connections.ts';
import {
    resolveRelayableIceEndpoint,
    resolveSdpRelayableIceEndpoints,
    toStandInIceCandidate,
    toStandInSdp,
    type RelayableIceEndpoint,
    type StandInPortByRealPort
} from './relayed-ice-candidates.ts';

export namespace RelayedPeerEndpoints {
    export interface CreateInput {
        readonly relay: NetworkImpairmentDatagramRelay;
        readonly timers: Timers;
        /** How long a remote candidate waits for the page that gathered it to register its port. */
        readonly registrationWaitMs: number;
    }

    /** A candidate a page's own peer connection gathered, before any other page can have heard of it. */
    export interface LocalCandidate {
        /** The test's name for the page, the same in every run. */
        readonly pageLabel: string;
        readonly candidate: string;
    }

    /** A real port, the owner label the relay holds for it and the port on the loopback address that stands in for it. */
    export interface StandIn extends NetworkImpairmentDatagramRelay.Endpoint {
        readonly standInPort: number;
    }
}

/** A port whose remote candidate arrived before its registration; naming it, or closing, ends the wait. */
type EndRegistrationWait = (endpoint: NetworkImpairmentDatagramRelay.Endpoint | 'closed') => void;

/**
 * A page registers a candidate before its own code can send it on, and no candidate was seen to arrive before its
 * registration, on a loaded machine included. The wait guards against a page whose registration is held up; a
 * port that no page registers gets its stand-in this much later.
 */
const DEFAULT_REGISTRATION_WAIT_MS = 5000;

/**
 * The stand-ins of the UDP ports that the peer connections of a test's pages gathered, and the candidates and
 * session descriptions rewritten to name them, so that the pages send to each other through the relay alone.
 *
 * The relay names a link by the owners of its two ports, so each port is given its page's label as its owner. The
 * page that gathers a candidate registers it, and a page that is handed it as a remote candidate gets its
 * stand-in, waiting for a registration that is still on its way. A remote port no page registers in time is given
 * to the relay as `unregistered-<n>`, in the order such ports are first asked for. The relay answers the owner
 * label in force for a port, which is what `getStandIns` holds: a port the relay had already named, because its
 * packets arrived first and nobody named it, keeps that name.
 *
 * Only IPv4 UDP host candidates have a stand-in; every other candidate is removed.
 */
export class RelayedPeerEndpoints {
    readonly #input: RelayedPeerEndpoints.CreateInput;
    readonly #standInPortByRealPort = new Map<number, Promise<number | undefined>>();
    readonly #endRegistrationWaitByRealPort = new Map<number, EndRegistrationWait>();
    readonly #standIns: RelayedPeerEndpoints.StandIn[] = [];
    readonly #standInFailures: NetworkImpairmentDatagramRelay.StandInFailure[] = [];
    #unregisteredEndpointCount = 0;
    #closed = false;

    constructor(input: RelayedPeerEndpoints.CreateInput) {
        this.#input = input;
    }

    /** On the machine's elapsed clock and timers, with the default wait for a registration. */
    static createDefault(relay: NetworkImpairmentDatagramRelay): RelayedPeerEndpoints {
        return new RelayedPeerEndpoints({
            relay,
            timers: createDefaultElapsedTimers(),
            registrationWaitMs: DEFAULT_REGISTRATION_WAIT_MS
        });
    }

    /** What a page's installed peer connections ask through their binding; the answer is theirs alone to read. */
    async answerPageRequest(pageLabel: string, request: RelayedPeerConnectionRequest): Promise<string | null> {
        if (request.kind === 'local-candidate') {
            this.registerLocalCandidate({ pageLabel, candidate: request.candidate });
            return null;
        }
        return request.kind === 'remote-candidate'
            ? await this.toStandInCandidate(request.candidate) ?? null
            : await this.toStandInSdp(request.sdp);
    }

    /** Gives the port of a UDP host candidate its page as owner and opens its stand-in; no other candidate has one. */
    registerLocalCandidate(local: RelayedPeerEndpoints.LocalCandidate): void {
        const endpoint = resolveRelayableIceEndpoint(local.candidate);
        if (endpoint === undefined) {
            return;
        }
        const owned = { ...endpoint, ownerLabel: local.pageLabel };
        const endRegistrationWait = this.#endRegistrationWaitByRealPort.get(endpoint.realPort);
        if (endRegistrationWait !== undefined) {
            endRegistrationWait(owned);
        }
        else if (!this.#standInPortByRealPort.has(endpoint.realPort)) {
            this.#standInPortByRealPort.set(endpoint.realPort, this.#openStandIn(owned));
        }
    }

    /** The remote candidate as a page may hand it to its browser; none for one that has no stand-in. */
    async toStandInCandidate(candidate: string): Promise<string | undefined> {
        const endpoint = resolveRelayableIceEndpoint(candidate);
        return endpoint === undefined
            ? undefined
            : toStandInIceCandidate(candidate, await this.#readStandInPorts([endpoint]));
    }

    /** The remote session description as a page may hand it to its browser. */
    async toStandInSdp(sdp: string): Promise<string> {
        return toStandInSdp(sdp, await this.#readStandInPorts(resolveSdpRelayableIceEndpoints(sdp)));
    }

    /** Every stand-in opened so far, in the order they opened. */
    getStandIns(): readonly RelayedPeerEndpoints.StandIn[] {
        return [...this.#standIns];
    }

    /** Why a port has no stand-in; its candidates were removed, so its peer connection cannot connect. */
    getStandInFailures(): readonly NetworkImpairmentDatagramRelay.StandInFailure[] {
        return [...this.#standInFailures];
    }

    /**
     * Ends every wait for a registration, leaving no timer: the candidates that waited are answered without a
     * stand-in, and so is a port first asked for later. Close it with its relay, after which no port gets one.
     */
    close(): void {
        this.#closed = true;
        for (const endRegistrationWait of [...this.#endRegistrationWaitByRealPort.values()]) {
            endRegistrationWait('closed');
        }
    }

    async #readStandInPorts(endpoints: readonly RelayableIceEndpoint[]): Promise<StandInPortByRealPort> {
        const standInPorts = await Promise.all(endpoints.map(async (endpoint) => {
            const standInPort = await this.#readStandInPort(endpoint);
            return standInPort === undefined ? [] : [[endpoint.realPort, standInPort] as const];
        }));
        return new Map(standInPorts.flat());
    }

    #readStandInPort(endpoint: RelayableIceEndpoint): Promise<number | undefined> {
        const held = this.#standInPortByRealPort.get(endpoint.realPort);
        if (held !== undefined) {
            return held;
        }
        if (this.#closed) {
            return Promise.resolve(undefined);
        }
        const standInPort = this.#waitForRegistration(endpoint)
            .then((owned) => owned === 'closed' ? undefined : this.#openStandIn(owned));
        this.#standInPortByRealPort.set(endpoint.realPort, standInPort);
        return standInPort;
    }

    /** The endpoint as its page registers it, or as `unregistered-<n>` once the wait has passed. */
    #waitForRegistration(endpoint: RelayableIceEndpoint): Promise<NetworkImpairmentDatagramRelay.Endpoint | 'closed'> {
        return new Promise((resolve) => {
            const cancelWait = this.#input.timers.schedule(() => {
                this.#endRegistrationWaitByRealPort.delete(endpoint.realPort);
                this.#unregisteredEndpointCount += 1;
                resolve({ ...endpoint, ownerLabel: `unregistered-${this.#unregisteredEndpointCount}` });
            }, this.#input.registrationWaitMs);
            this.#endRegistrationWaitByRealPort.set(endpoint.realPort, (owned) => {
                cancelWait();
                this.#endRegistrationWaitByRealPort.delete(endpoint.realPort);
                resolve(owned);
            });
        });
    }

    async #openStandIn(endpoint: NetworkImpairmentDatagramRelay.Endpoint): Promise<number | undefined> {
        const opened = await this.#input.relay.openStandIn(endpoint);
        return opened.fold<number | undefined>(
            (failure) => {
                this.#standInFailures.push(failure);
                return undefined;
            },
            ({ standInPort, ownerLabel }) => {
                this.#standIns.push({ ...endpoint, ownerLabel, standInPort });
                return standInPort;
            }
        );
    }
}
