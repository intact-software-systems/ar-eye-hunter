import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { isIPv4 } from 'node:net';

import { Either } from '@shared/resilience/Either.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { NetworkImpairmentUnitCount } from './create-network-impairment-link.ts';
import { NetworkImpairmentHeldUnits } from './network-impairment-held-units.ts';
import { NetworkImpairmentRelayLinks, type NetworkImpairmentRelayCounts } from './network-impairment-relay-links.ts';
import type { NetworkImpairment } from './network-impairment.ts';

export namespace NetworkImpairmentDatagramRelay {
    export interface CreateInput {
        readonly impairment: NetworkImpairment;
        /** An elapsed clock for arrival times, the timer that releases a held packet and the wait for an owner. */
        readonly timers: Timers;
        /**
         * How long the packets of a port that has no owner yet wait for `openStandIn` to name it. A browser sends
         * a peer connection's first packet before its page can have named the port, so the wait covers the time
         * the page's registration takes to arrive.
         */
        readonly ownerWaitMs: number;
    }

    /**
     * A real UDP socket of this machine and the label of what owns it, which is the same in every run. The relay
     * knows an endpoint by its port alone, whatever address its packets come from: a socket bound to every address
     * sends from the loopback address, and one bound to an interface's address sends from that one.
     */
    export interface Endpoint {
        /** The IPv4 address the endpoint's packets are passed on to. */
        readonly realHost: string;
        readonly realPort: number;
        /** A test's name for the page whose socket it is; several ports may have one owner. */
        readonly ownerLabel: string;
    }

    /** A bound stand-in and the owner label in force for its real port, which is the first one the port was given. */
    export interface StandIn {
        readonly standInPort: number;
        readonly ownerLabel: string;
    }

    export type StandInFailure =
        | Readonly<{ kind: 'relay-closed'; }>
        | Readonly<{ kind: 'real-host-not-ipv4'; realHost: string; }>
        | Readonly<{ kind: 'bind-failed'; cause: Error; }>;

    export interface Counts extends NetworkImpairmentRelayCounts {
        /**
         * The packets a stall dropped since the impairment was last set: each one that arrived during the stall,
         * and each one held when the stall began, which its link had already counted as released.
         */
        readonly stallDropped: NetworkImpairmentUnitCount;
    }
}

interface StandIn {
    readonly endpoint: NetworkImpairmentDatagramRelay.Endpoint;
    readonly socket: Socket;
    /** Settles once the stand-in's own port is bound, or could not be. */
    readonly opened: Promise<
        Either<NetworkImpairmentDatagramRelay.StandInFailure, NetworkImpairmentDatagramRelay.StandIn>
    >;
}

/** A packet from a port without an owner, as it arrived. */
interface AwaitingPacket {
    readonly packet: Buffer;
    readonly arrivalMs: number;
    readonly destination: StandIn;
}

/** A port seen as a packet's source before `openStandIn` named it. */
interface AwaitedOwner {
    readonly realHost: string;
    /** In arrival order. */
    readonly packets: AwaitingPacket[];
    readonly cancelWait: () => void;
}

interface HeldPacket {
    readonly packet: Buffer;
    readonly source: StandIn;
    readonly destination: StandIn;
}

/** The two ports that exchange packets, numbered among the connections of their two owners. */
interface RelayedConnection {
    readonly ordinal: number;
    /** The stand-in of the port that sent the connection's first packet. */
    readonly firstSource: StandIn;
}

const LOOPBACK_ADDRESS = '127.0.0.1';
const NO_UNITS: NetworkImpairmentUnitCount = { units: 0, bytes: 0 };
/**
 * A page's registration crosses one browser binding, which takes milliseconds. Five seconds is for a machine that
 * holds it up; a port no page ever names sends its first packets this much later.
 */
const DEFAULT_OWNER_WAIT_MS = 5000;

/**
 * A user-space UDP relay that applies one impairment to every direction between the endpoints it stands in for.
 * Each real port has a stand-in port on the loopback address; a peer that is told the stand-in instead of the
 * real address and port sends through the relay. A packet that reaches the stand-in of X from port P is passed on
 * to X from the stand-in of P, so the answer of X returns through the relay to P and seems to come from X's
 * stand-in.
 *
 * Each direction is one datagram link, named `<source owner>><destination owner>#<n>`: the owner labels of its two
 * ports, and n, which counts the connections (pairs of ports that exchange a packet) between those two owners in
 * the order each first carries a packet in either direction. So the link of the first connection from `sender` to
 * `receiver` is `sender>receiver#1` in every run and its answers travel `receiver>sender#1`, whatever the ports
 * are and whatever else the pages connect to; a second connection of the two, after a hand-over or a reload, is
 * `#2`. The link decides each packet at its arrival: lost, dropped behind the cap, or passed on at a later time. A
 * relay with a cap and no queue limit holds whatever its senders offer.
 *
 * What is not stable from run to run: two connections of one pair of owners that start together are numbered by
 * whichever carries a packet first. Between two ports of one owner label, as two pages of one browser context
 * have, the direction of the connection's first packet is `<owner>><owner>#<n>` and the other is the same name
 * with `:back`, so which page sends first decides the names. An owner that gathers a port on each of several
 * interfaces has a connection for each pair of ports that exchange a packet.
 *
 * A port is named by `openStandIn`. A packet from a port not named yet is held, in arrival order and offered to no
 * link, until the port is named or `ownerWaitMs` has passed; a port nobody named by then becomes `first-seen-<n>`,
 * in the order such ports give up waiting. That name marks a socket whose owner never told the relay of it.
 *
 * The relay knows a port by its number alone: two sockets with one port number, on different addresses of this
 * machine or one after the other, share a stand-in, the owner label of the first and their connections' links.
 */
export class NetworkImpairmentDatagramRelay {
    readonly #input: NetworkImpairmentDatagramRelay.CreateInput;
    readonly #links: NetworkImpairmentRelayLinks;
    readonly #heldPackets: NetworkImpairmentHeldUnits<HeldPacket>;
    readonly #standInByRealPort = new Map<number, StandIn>();
    readonly #awaitedOwnerByRealPort = new Map<number, AwaitedOwner>();
    readonly #connectionByPortPair = new Map<string, RelayedConnection>();
    readonly #connectionCountByOwnerPair = new Map<string, number>();
    readonly #firstSeenOwnerLabels: string[] = [];
    #stalled = false;
    #stallDropped = NO_UNITS;
    #closed = false;

    private constructor(input: NetworkImpairmentDatagramRelay.CreateInput, links: NetworkImpairmentRelayLinks) {
        this.#input = input;
        this.#links = links;
        this.#heldPackets = new NetworkImpairmentHeldUnits(input.timers, (held) => this.#sendPacket(held));
    }

    /** A relay that stands in for no port yet; left names every issue of an impairment that cannot be applied. */
    static create(
        input: NetworkImpairmentDatagramRelay.CreateInput
    ): Either<readonly string[], NetworkImpairmentDatagramRelay> {
        return NetworkImpairmentRelayLinks.create('datagram', input.impairment)
            .fold<Either<readonly string[], NetworkImpairmentDatagramRelay>>(
                (issues) => Either.ofLeft(issues),
                (links) => Either.ofRight(new NetworkImpairmentDatagramRelay(input, links))
            );
    }

    /** `create` on the machine's elapsed clock and timers, with the default wait for an owner. */
    static createDefault(impairment: NetworkImpairment): Either<readonly string[], NetworkImpairmentDatagramRelay> {
        return NetworkImpairmentDatagramRelay.create({
            impairment,
            timers: createDefaultElapsedTimers(),
            ownerWaitMs: DEFAULT_OWNER_WAIT_MS
        });
    }

    /**
     * The stand-in of a real port, bound on first request, with the owner label in force for the port: the one
     * given here, unless the port already had one. The packets that waited for the port's owner are then offered
     * to their links, in the order and with the times they arrived.
     */
    async openStandIn(
        endpoint: NetworkImpairmentDatagramRelay.Endpoint
    ): Promise<Either<NetworkImpairmentDatagramRelay.StandInFailure, NetworkImpairmentDatagramRelay.StandIn>> {
        if (this.#closed) {
            return Either.ofLeft({ kind: 'relay-closed' });
        }
        if (!isIPv4(endpoint.realHost)) {
            return Either.ofLeft({ kind: 'real-host-not-ipv4', realHost: endpoint.realHost });
        }
        const standIn = this.#standInByRealPort.get(endpoint.realPort) ?? this.#bindStandIn(endpoint);
        this.#offerAwaitingPackets(standIn);
        return standIn.opened;
    }

    /**
     * Replaces the impairment of every direction and ends a stall. Each link starts again at its sequence's
     * beginning and the counts start again at zero. The packets still held are offered again, in the order they
     * arrived and as if they arrived now, to the new impairment's links, which count them: none keeps the time the
     * replaced impairment gave it, so a relay made unimpaired passes its whole backlog on at once. A refused
     * impairment changes nothing; left names every issue.
     */
    setImpairment(impairment: NetworkImpairment): Either<readonly string[], NetworkImpairment> {
        const replaced = this.#links.setImpairment(impairment);
        if (replaced.left !== undefined) {
            return replaced;
        }
        this.#stalled = false;
        this.#stallDropped = NO_UNITS;
        const arrivalMs = this.#input.timers.nowMs();
        for (const held of this.#heldPackets.takeAll()) {
            this.#offerPacket(held, arrivalMs);
        }
        return replaced;
    }

    /**
     * Drops every packet from now until the impairment is next set: those held, those waiting for an owner and
     * each one that arrives. They are counted as `stallDropped` and offered to no link, so a stall takes nothing
     * from any link's seeded sequence.
     */
    stall(): void {
        this.#stalled = true;
        for (const { packet } of this.#heldPackets.takeAll()) {
            this.#countStallDrop(packet);
        }
        for (const awaited of this.#awaitedOwnerByRealPort.values()) {
            awaited.packets.splice(0).forEach(({ packet }) => this.#countStallDrop(packet));
        }
    }

    getCounts(): NetworkImpairmentDatagramRelay.Counts {
        return { ...this.#links.getCounts(), stallDropped: this.#stallDropped };
    }

    /** Every `first-seen-<n>` the relay gave a port nobody named, for as long as the relay lives. */
    getFirstSeenOwnerLabels(): readonly string[] {
        return [...this.#firstSeenOwnerLabels];
    }

    /** The packets decided for a later time and not yet passed on. */
    getHeldPacketCount(): number {
        return this.#heldPackets.getUnitCount();
    }

    /** The packets that wait, offered to no link, for the port they came from to be named. */
    getOwnerAwaitingPacketCount(): number {
        return [...this.#awaitedOwnerByRealPort.values()].reduce((count, awaited) => count + awaited.packets.length, 0);
    }

    /** Closes every stand-in port and forgets every packet it holds; resolves when the ports are free. */
    async close(): Promise<void> {
        this.#closed = true;
        this.#heldPackets.discard();
        for (const awaited of this.#awaitedOwnerByRealPort.values()) {
            awaited.cancelWait();
        }
        this.#awaitedOwnerByRealPort.clear();
        const standIns = [...this.#standInByRealPort.values()];
        this.#standInByRealPort.clear();
        await Promise.all(standIns.map(closeStandIn));
    }

    #bindStandIn(endpoint: NetworkImpairmentDatagramRelay.Endpoint): StandIn {
        const socket = createSocket('udp4');
        const opened = new Promise<
            Either<NetworkImpairmentDatagramRelay.StandInFailure, NetworkImpairmentDatagramRelay.StandIn>
        >((resolve) => {
            // After the bind, an error is a packet the socket could not send, which is a packet lost.
            socket.on('error', (cause) => resolve(Either.ofLeft({ kind: 'bind-failed', cause: toError(cause) })));
            socket.once(
                'listening',
                () => resolve(Either.ofRight({ standInPort: socket.address().port, ownerLabel: endpoint.ownerLabel }))
            );
        });
        const standIn: StandIn = { endpoint, socket, opened };
        this.#standInByRealPort.set(endpoint.realPort, standIn);
        // A stand-in that did not bind stands in for nothing: the port may be named and bound again.
        void opened.then((bound) => bound.foldLeft(() => this.#forgetStandIn(standIn)));
        socket.on('message', (packet, sender) => this.#relayPacket(packet, sender, standIn));
        socket.bind(0, LOOPBACK_ADDRESS);
        return standIn;
    }

    #forgetStandIn(standIn: StandIn): void {
        if (this.#standInByRealPort.get(standIn.endpoint.realPort) === standIn) {
            this.#standInByRealPort.delete(standIn.endpoint.realPort);
        }
    }

    #relayPacket(packet: Buffer, sender: RemoteInfo, destination: StandIn): void {
        const arrivalMs = this.#input.timers.nowMs();
        if (this.#closed) {
            return;
        }
        if (this.#stalled) {
            this.#countStallDrop(packet);
            return;
        }
        const source = this.#standInByRealPort.get(sender.port);
        if (source === undefined) {
            this.#awaitOwner(sender).packets.push({ packet, arrivalMs, destination });
        }
        else {
            this.#offerPacket({ packet, source, destination }, arrivalMs);
        }
    }

    #awaitOwner(sender: RemoteInfo): AwaitedOwner {
        const awaited = this.#awaitedOwnerByRealPort.get(sender.port);
        if (awaited !== undefined) {
            return awaited;
        }
        const cancelWait = this.#input.timers.schedule(
            () => this.#nameFirstSeenEndpoint(sender),
            this.#input.ownerWaitMs
        );
        const created: AwaitedOwner = { realHost: sender.address, packets: [], cancelWait };
        this.#awaitedOwnerByRealPort.set(sender.port, created);
        return created;
    }

    /** Nobody named the port within the wait. */
    #nameFirstSeenEndpoint(sender: RemoteInfo): void {
        const ownerLabel = `first-seen-${this.#firstSeenOwnerLabels.length + 1}`;
        this.#firstSeenOwnerLabels.push(ownerLabel);
        const standIn = this.#bindStandIn({ realHost: sender.address, realPort: sender.port, ownerLabel });
        this.#offerAwaitingPackets(standIn);
    }

    #offerAwaitingPackets(source: StandIn): void {
        const awaited = this.#awaitedOwnerByRealPort.get(source.endpoint.realPort);
        if (awaited === undefined) {
            return;
        }
        awaited.cancelWait();
        this.#awaitedOwnerByRealPort.delete(source.endpoint.realPort);
        for (const { packet, arrivalMs, destination } of awaited.packets) {
            this.#offerPacket({ packet, source, destination }, arrivalMs);
        }
    }

    #offerPacket(held: HeldPacket, arrivalMs: number): void {
        const linkName = this.#nameLink(held.source, held.destination);
        const decision = this.#links.getLink(linkName, linkName).scheduleUnit({
            sizeBytes: held.packet.length,
            arrivalMs
        });
        if (decision.kind === 'release') {
            this.#heldPackets.hold(held, decision.releaseAtMs);
        }
    }

    #nameLink(source: StandIn, destination: StandIn): string {
        const sourceOwner = source.endpoint.ownerLabel;
        const destinationOwner = destination.endpoint.ownerLabel;
        const ports = [source.endpoint.realPort, destination.endpoint.realPort];
        const portPair = `${Math.min(...ports)}-${Math.max(...ports)}`;
        const connection = this.#connectionByPortPair.get(portPair) ??
            { ordinal: this.#countNextConnection(sourceOwner, destinationOwner), firstSource: source };
        this.#connectionByPortPair.set(portPair, connection);
        const linkName = `${sourceOwner}>${destinationOwner}#${connection.ordinal}`;
        return sourceOwner === destinationOwner && source !== connection.firstSource ? `${linkName}:back` : linkName;
    }

    #countNextConnection(sourceOwner: string, destinationOwner: string): number {
        const ownerPair = JSON.stringify([sourceOwner, destinationOwner].sort());
        const count = (this.#connectionCountByOwnerPair.get(ownerPair) ?? 0) + 1;
        this.#connectionCountByOwnerPair.set(ownerPair, count);
        return count;
    }

    #countStallDrop(packet: Buffer): void {
        this.#stallDropped = {
            units: this.#stallDropped.units + 1,
            bytes: this.#stallDropped.bytes + packet.length
        };
    }

    /**
     * From the source's stand-in, so the destination answers to it. A send before the bind waits for the bind. A
     * stand-in the relay no longer holds, because it did not bind or the relay closed, sends nothing: its socket
     * would bind itself to a port of every address.
     */
    #sendPacket(held: HeldPacket): void {
        if (this.#standInByRealPort.get(held.source.endpoint.realPort) !== held.source) {
            return;
        }
        const { realPort, realHost } = held.destination.endpoint;
        held.source.socket.send(held.packet, realPort, realHost);
    }
}

async function closeStandIn(standIn: StandIn): Promise<void> {
    await standIn.opened;
    await new Promise<void>((resolve) => standIn.socket.close(() => resolve()));
}
