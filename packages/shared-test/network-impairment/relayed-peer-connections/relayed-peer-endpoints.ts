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
        /** Any text that tells this peer connection from every other one of pages with that label. */
        readonly peerConnectionId: string;
        readonly candidate: string;
    }

    /** An endpoint as the relay was given it, and the port on the loopback address that stands in for it. */
    export interface StandIn extends NetworkImpairmentDatagramRelay.Endpoint {
        readonly standInPort: number;
    }
}

/** A port whose remote candidate arrived before its registration; naming it ends the wait. */
type NameAwaitedEndpoint = (endpoint: NetworkImpairmentDatagramRelay.Endpoint) => void;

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
 * A link's seed comes from its endpoints' names, so each port is named by what stays the same from run to run and
 * not by its number: `<page label>/pc<n>/c<m>`, where n counts the peer connections of the pages with that label
 * in the order each first gathered a UDP host candidate, and m counts that connection's UDP host candidates in the
 * order it gathered them. The page that gathers a candidate registers it, and a page that is handed it as a remote
 * candidate gets its stand-in, waiting for a registration that is still on its way.
 *
 * What is not stable: a page that opens several peer connections at once numbers them in the order their first
 * candidates appear, which the browser decides. A remote port no page registers in time is named
 * `unregistered-<n>` in the order such ports are first asked for, so its links repeat only when that order does.
 * A port number the machine gives to a second socket keeps the name of the first.
 */
export class RelayedPeerEndpoints {
    readonly #input: RelayedPeerEndpoints.CreateInput;
    readonly #standInPortByRealPort = new Map<number, Promise<number | undefined>>();
    readonly #nameAwaitedEndpointByRealPort = new Map<number, NameAwaitedEndpoint>();
    readonly #peerConnectionNameById = new Map<string, string>();
    readonly #peerConnectionCountByPageLabel = new Map<string, number>();
    readonly #candidateCountByPeerConnectionName = new Map<string, number>();
    readonly #standIns: RelayedPeerEndpoints.StandIn[] = [];
    readonly #standInFailures: NetworkImpairmentDatagramRelay.StandInFailure[] = [];
    #unregisteredEndpointCount = 0;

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
            this.registerLocalCandidate({ pageLabel, ...request });
            return null;
        }
        return request.kind === 'remote-candidate'
            ? await this.toStandInCandidate(request.candidate) ?? null
            : await this.toStandInSdp(request.sdp);
    }

    /** Names the port of a UDP host candidate and opens its stand-in; any other candidate has no port to name. */
    registerLocalCandidate(local: RelayedPeerEndpoints.LocalCandidate): void {
        const endpoint = resolveRelayableIceEndpoint(local.candidate);
        if (endpoint === undefined) {
            return;
        }
        const nameAwaitedEndpoint = this.#nameAwaitedEndpointByRealPort.get(endpoint.realPort);
        if (nameAwaitedEndpoint === undefined && this.#standInPortByRealPort.has(endpoint.realPort)) {
            return;
        }
        const named = { ...endpoint, endpointName: this.#nameNextCandidate(local) };
        if (nameAwaitedEndpoint === undefined) {
            this.#standInPortByRealPort.set(endpoint.realPort, this.#openStandIn(named));
        }
        else {
            nameAwaitedEndpoint(named);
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

    #nameNextCandidate(local: RelayedPeerEndpoints.LocalCandidate): string {
        const peerConnectionKey = JSON.stringify([local.pageLabel, local.peerConnectionId]);
        const peerConnectionName = this.#peerConnectionNameById.get(peerConnectionKey) ??
            `${local.pageLabel}/pc${countNext(this.#peerConnectionCountByPageLabel, local.pageLabel)}`;
        this.#peerConnectionNameById.set(peerConnectionKey, peerConnectionName);
        return `${peerConnectionName}/c${countNext(this.#candidateCountByPeerConnectionName, peerConnectionName)}`;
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
        const standInPort = this.#waitForRegistration(endpoint).then((named) => this.#openStandIn(named));
        this.#standInPortByRealPort.set(endpoint.realPort, standInPort);
        return standInPort;
    }

    /** The endpoint as its page registers it, or under a fallback name once the wait has passed. */
    #waitForRegistration(endpoint: RelayableIceEndpoint): Promise<NetworkImpairmentDatagramRelay.Endpoint> {
        return new Promise((resolve) => {
            const cancelWait = this.#input.timers.schedule(() => {
                this.#nameAwaitedEndpointByRealPort.delete(endpoint.realPort);
                this.#unregisteredEndpointCount += 1;
                resolve({ ...endpoint, endpointName: `unregistered-${this.#unregisteredEndpointCount}` });
            }, this.#input.registrationWaitMs);
            this.#nameAwaitedEndpointByRealPort.set(endpoint.realPort, (named) => {
                cancelWait();
                this.#nameAwaitedEndpointByRealPort.delete(endpoint.realPort);
                resolve(named);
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
            (standInPort) => {
                this.#standIns.push({ ...endpoint, standInPort });
                return standInPort;
            }
        );
    }
}

/** Adds one to the count held for a key and answers it; the first answer for a key is 1. */
function countNext(countByKey: Map<string, number>, key: string): number {
    const count = (countByKey.get(key) ?? 0) + 1;
    countByKey.set(key, count);
    return count;
}
