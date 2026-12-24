import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { isIPv4 } from 'node:net';

import { Either } from '@shared/resilience/Either.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { NetworkImpairmentHeldUnits } from './network-impairment-held-units.ts';
import { NetworkImpairmentRelayLinks, type NetworkImpairmentRelayCounts } from './network-impairment-relay-links.ts';
import type { NetworkImpairment } from './network-impairment.ts';

export namespace NetworkImpairmentDatagramRelay {
    export interface CreateInput {
        readonly impairment: NetworkImpairment;
        /** An elapsed clock for arrival times and the timer that releases a held packet. */
        readonly timers: Timers;
    }

    /**
     * A real UDP socket of this machine and the name its links are known by in every run. The relay knows an
     * endpoint by its port alone, whatever address its packets come from: a socket bound to every address sends
     * from the loopback address, and one bound to an interface's address sends from that one.
     */
    export interface Endpoint {
        /** The IPv4 address the endpoint's packets are passed on to. */
        readonly realHost: string;
        readonly realPort: number;
        readonly endpointName: string;
    }

    export type StandInFailure =
        | Readonly<{ kind: 'relay-closed'; }>
        | Readonly<{ kind: 'real-host-not-ipv4'; realHost: string; }>
        | Readonly<{ kind: 'endpoint-name-in-use'; endpointName: string; realPort: number; }>
        | Readonly<{ kind: 'bind-failed'; cause: Error; }>;
}

interface StandIn {
    readonly endpoint: NetworkImpairmentDatagramRelay.Endpoint;
    readonly socket: Socket;
    /** The stand-in's own port once it is bound. */
    readonly port: Promise<Either<NetworkImpairmentDatagramRelay.StandInFailure, number>>;
}

interface HeldPacket {
    readonly packet: Buffer;
    readonly source: StandIn;
    readonly destination: StandIn;
}

const LOOPBACK_ADDRESS = '127.0.0.1';

/**
 * A user-space UDP relay that applies one impairment to every direction between the endpoints it stands in for.
 * Each real port has a stand-in port on the loopback address; a peer that is told the stand-in instead of the
 * real address and port sends through the relay. A packet that reaches the stand-in of X from port P is passed on to X from the
 * stand-in of P, so the answer of X returns through the relay to P and seems to come from X's stand-in.
 *
 * Each direction is one datagram link, named `<source endpoint name>><destination endpoint name>`. The link decides
 * each packet at its arrival: lost, dropped behind the cap, or passed on at a later time. A relay with a cap and
 * no queue limit holds whatever its senders offer.
 */
export class NetworkImpairmentDatagramRelay {
    readonly #timers: Timers;
    readonly #links: NetworkImpairmentRelayLinks;
    readonly #heldPackets: NetworkImpairmentHeldUnits<HeldPacket>;
    readonly #standInByRealPort = new Map<number, StandIn>();
    #firstSeenEndpointCount = 0;
    #closed = false;

    private constructor(timers: Timers, links: NetworkImpairmentRelayLinks) {
        this.#timers = timers;
        this.#links = links;
        this.#heldPackets = new NetworkImpairmentHeldUnits(timers, (held) => this.#sendPacket(held));
    }

    /** A relay that stands in for no port yet; left names every issue of an impairment that cannot be applied. */
    static create(
        input: NetworkImpairmentDatagramRelay.CreateInput
    ): Either<readonly string[], NetworkImpairmentDatagramRelay> {
        return NetworkImpairmentRelayLinks.create('datagram', input.impairment)
            .fold<Either<readonly string[], NetworkImpairmentDatagramRelay>>(
                (issues) => Either.ofLeft(issues),
                (links) => Either.ofRight(new NetworkImpairmentDatagramRelay(input.timers, links))
            );
    }

    /** `create` on the machine's elapsed clock and timers. */
    static createDefault(impairment: NetworkImpairment): Either<readonly string[], NetworkImpairmentDatagramRelay> {
        return NetworkImpairmentDatagramRelay.create({ impairment, timers: createDefaultElapsedTimers() });
    }

    /**
     * The stand-in port of a real port, bound on first request; a port the relay already stands in for keeps the
     * name and address it was first given. Name an endpoint here before its first packet reaches the relay: a port
     * first seen as a packet's source is named `first-seen-<n>` in the order such ports appear, and keeps that
     * name, so its links repeat across runs only when that order does.
     */
    async openStandIn(
        endpoint: NetworkImpairmentDatagramRelay.Endpoint
    ): Promise<Either<NetworkImpairmentDatagramRelay.StandInFailure, number>> {
        if (this.#closed) {
            return Either.ofLeft({ kind: 'relay-closed' });
        }
        if (!isIPv4(endpoint.realHost)) {
            return Either.ofLeft({ kind: 'real-host-not-ipv4', realHost: endpoint.realHost });
        }
        const held = this.#standInByRealPort.get(endpoint.realPort);
        if (held !== undefined) {
            return held.port;
        }
        const named = [...this.#standInByRealPort.values()]
            .find((standIn) => standIn.endpoint.endpointName === endpoint.endpointName);
        if (named !== undefined) {
            return Either.ofLeft({
                kind: 'endpoint-name-in-use',
                endpointName: named.endpoint.endpointName,
                realPort: named.endpoint.realPort
            });
        }
        return this.#bindStandIn(endpoint).port;
    }

    /**
     * Replaces the impairment of every direction from the next packet on; each link starts again at its seed's
     * beginning and the counts start again at zero. A packet already held is still passed on at the time it was
     * given. A refused impairment changes nothing; left names every issue.
     */
    setImpairment(impairment: NetworkImpairment): Either<readonly string[], NetworkImpairment> {
        return this.#links.setImpairment(impairment);
    }

    getCounts(): NetworkImpairmentRelayCounts {
        return this.#links.getCounts();
    }

    /** The packets decided for a later time and not yet passed on. */
    getHeldPacketCount(): number {
        return this.#heldPackets.getUnitCount();
    }

    /** Closes every stand-in port and forgets every held packet; resolves when the ports are free. */
    async close(): Promise<void> {
        this.#closed = true;
        this.#heldPackets.discard();
        const standIns = [...this.#standInByRealPort.values()];
        this.#standInByRealPort.clear();
        await Promise.all(standIns.map(closeStandIn));
    }

    #bindStandIn(endpoint: NetworkImpairmentDatagramRelay.Endpoint): StandIn {
        const socket = createSocket('udp4');
        const port = new Promise<Either<NetworkImpairmentDatagramRelay.StandInFailure, number>>((resolve) => {
            // After the bind, an error is a packet the socket could not send, which is a packet lost.
            socket.on('error', (cause) => resolve(Either.ofLeft({ kind: 'bind-failed', cause: toError(cause) })));
            socket.once('listening', () => resolve(Either.ofRight(socket.address().port)));
        });
        const standIn: StandIn = { endpoint, socket, port };
        this.#standInByRealPort.set(endpoint.realPort, standIn);
        socket.on('message', (packet, sender) => this.#relayPacket(packet, sender, standIn));
        socket.bind(0, LOOPBACK_ADDRESS);
        return standIn;
    }

    #relayPacket(packet: Buffer, sender: RemoteInfo, destination: StandIn): void {
        const arrivalMs = this.#timers.nowMs();
        if (this.#closed) {
            return;
        }
        const source = this.#standInByRealPort.get(sender.port) ?? this.#bindFirstSeenStandIn(sender);
        const decision = this.#links
            .getLink(`${source.endpoint.endpointName}>${destination.endpoint.endpointName}`)
            .scheduleUnit({ sizeBytes: packet.length, arrivalMs });
        if (decision.kind === 'release') {
            this.#heldPackets.hold({ packet, source, destination }, decision.releaseAtMs);
        }
    }

    #bindFirstSeenStandIn(sender: RemoteInfo): StandIn {
        this.#firstSeenEndpointCount += 1;
        return this.#bindStandIn({
            realHost: sender.address,
            realPort: sender.port,
            endpointName: `first-seen-${this.#firstSeenEndpointCount}`
        });
    }

    /** From the source's stand-in, so the destination answers to it. A send before the bind waits for the bind. */
    #sendPacket(held: HeldPacket): void {
        const { realPort, realHost } = held.destination.endpoint;
        held.source.socket.send(held.packet, realPort, realHost);
    }
}

async function closeStandIn(standIn: StandIn): Promise<void> {
    await standIn.port;
    await new Promise<void>((resolve) => standIn.socket.close(() => resolve()));
}
