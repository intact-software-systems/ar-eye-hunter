import { createConnection, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { Either } from '@shared/resilience/Either.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { NetworkImpairmentRelayLinks, type NetworkImpairmentRelayCounts } from './network-impairment-relay-links.ts';
import { NetworkImpairmentStreamDirection } from './network-impairment-stream-direction.ts';
import type { NetworkImpairment } from './network-impairment.ts';

export namespace NetworkImpairmentStreamRelay {
    /** Where the relay listens and what it stands in front of. A listen port of 0 takes any free port. */
    export interface Route {
        readonly listenHost: string;
        readonly listenPort: number;
        readonly upstreamHost: string;
        readonly upstreamPort: number;
    }

    export interface OpenInput {
        readonly impairment: NetworkImpairment;
        readonly route: Route;
        readonly direction: NetworkImpairmentStreamDirection.Config;
        /** An elapsed clock for arrival times and the timer that releases a held segment. */
        readonly timers: Timers;
    }

    export interface DefaultOpenInput {
        readonly impairment: NetworkImpairment;
        readonly route: Route;
    }

    export type OpenFailure =
        | Readonly<{ kind: 'impairment-refused'; issues: readonly string[]; }>
        | Readonly<{ kind: 'listen-failed'; cause: Error; }>;
}

interface RelayedConnection {
    readonly client: Socket;
    readonly upstream: Socket;
    readonly toUpstream: NetworkImpairmentStreamDirection;
    readonly toClient: NetworkImpairmentStreamDirection;
}

/** The payload of one TCP segment on an Ethernet path: 1,500 bytes less the IPv4 and TCP headers. */
export const NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES = 1460;
/**
 * Four socket reads. Under a latency it is also the most bytes on the way at once in a direction, so the relay
 * itself carries no more than this bound divided by the latency each second: 2.6 MB a second at 100 ms.
 */
export const NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES = 262_144;
const TO_UPSTREAM_SEQUENCE_NAME = 'client>upstream';
const TO_CLIENT_SEQUENCE_NAME = 'upstream>client';

/**
 * A user-space TCP relay that applies one impairment to each direction of every connection it accepts. It connects
 * each accepted connection to the upstream and passes bytes both ways without reading them as any protocol, so it
 * stands in front of an HTTP and WebSocket server as it would in front of any other, and impairs every request of
 * a page as it impairs the page's WebSocket.
 *
 * Each connection has two stream links, counted as `<n>:client>upstream` and `<n>:upstream>client`, where n counts
 * the connections in the order the relay accepted them. That order is the browser's affair and differs from run to
 * run, so n is no part of what a link does: every link of a direction follows the one seeded sequence of
 * `client>upstream` or of `upstream>client` from its beginning. A stream link delays and meters bytes and never
 * loses one; what a held direction does to its sender and to an end is stated on `NetworkImpairmentStreamDirection`.
 */
export class NetworkImpairmentStreamRelay {
    readonly #input: NetworkImpairmentStreamRelay.OpenInput;
    readonly #links: NetworkImpairmentRelayLinks;
    readonly #server: Server;
    readonly #connections = new Set<RelayedConnection>();
    #acceptedConnectionCount = 0;
    #stalled = false;

    private constructor(
        input: NetworkImpairmentStreamRelay.OpenInput,
        links: NetworkImpairmentRelayLinks,
        server: Server
    ) {
        this.#input = input;
        this.#links = links;
        this.#server = server;
        server.on('connection', (client) => this.#relayConnection(client));
    }

    /** A listening relay. Left names an impairment a stream cannot apply, or why the relay could not listen. */
    static async open(
        input: NetworkImpairmentStreamRelay.OpenInput
    ): Promise<Either<NetworkImpairmentStreamRelay.OpenFailure, NetworkImpairmentStreamRelay>> {
        return await NetworkImpairmentRelayLinks.create('stream', input.impairment).fold<
            Promise<Either<NetworkImpairmentStreamRelay.OpenFailure, NetworkImpairmentStreamRelay>>
        >(
            async (issues) => Either.ofLeft({ kind: 'impairment-refused', issues }),
            (links) => NetworkImpairmentStreamRelay.#listen(input, links)
        );
    }

    static async #listen(
        input: NetworkImpairmentStreamRelay.OpenInput,
        links: NetworkImpairmentRelayLinks
    ): Promise<Either<NetworkImpairmentStreamRelay.OpenFailure, NetworkImpairmentStreamRelay>> {
        // Each side's half-close is passed on by its direction, behind the bytes held before it.
        const server = createServer({ allowHalfOpen: true });
        const relay = new NetworkImpairmentStreamRelay(input, links, server);
        const listenError = await new Promise<Error | undefined>((resolve) => {
            server.once('error', resolve);
            server.listen(input.route.listenPort, input.route.listenHost, () => resolve(undefined));
        });
        return listenError === undefined
            ? Either.ofRight(relay)
            : Either.ofLeft({ kind: 'listen-failed', cause: toError(listenError) });
    }

    /** `open` on the machine's elapsed clock and timers, with one TCP segment a unit and the default bound. */
    static openDefault(
        input: NetworkImpairmentStreamRelay.DefaultOpenInput
    ): Promise<Either<NetworkImpairmentStreamRelay.OpenFailure, NetworkImpairmentStreamRelay>> {
        return NetworkImpairmentStreamRelay.open({
            ...input,
            direction: {
                segmentBytes: NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES,
                maxHeldBytes: NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES
            },
            timers: createDefaultElapsedTimers()
        });
    }

    /** The port the relay listens on, which is the one it was given unless that was 0. */
    getListenPort(): number {
        return (this.#server.address() as AddressInfo).port;
    }

    /**
     * Replaces the impairment of every direction, of the connections open now and of later ones, and ends a stall.
     * Each link starts again at its sequence's beginning and the counts start again at zero. The bytes a direction
     * holds and has not written yet are offered again, in order and as if they arrived now, to the new
     * impairment's link, which counts them: none keeps the time the replaced impairment gave it, so a relay made unimpaired writes its
     * whole backlog at once. A refused impairment changes nothing; left names every issue.
     */
    setImpairment(impairment: NetworkImpairment): Either<readonly string[], NetworkImpairment> {
        const replaced = this.#links.setImpairment(impairment);
        if (replaced.left !== undefined) {
            return replaced;
        }
        this.#stalled = false;
        for (const { toUpstream, toClient } of this.#connections) {
            toUpstream.reofferHeldUnits();
            toClient.reofferHeldUnits();
        }
        return replaced;
    }

    /**
     * Writes nothing more in either direction of any connection, open now or accepted later, until the impairment is
     * next set: each direction holds what it reads up to its bound and then stops reading its source, so both
     * senders meet real backpressure. What was already written to a socket whose reader is slow still reaches that
     * reader, as `NetworkImpairmentStreamDirection` states. The bytes held go on, in order, when the stall ends. A stalled direction
     * offers nothing to its link, so the counts stand still.
     */
    stall(): void {
        this.#stalled = true;
        for (const { toUpstream, toClient } of this.#connections) {
            toUpstream.stall();
            toClient.stall();
        }
    }

    getCounts(): NetworkImpairmentRelayCounts {
        return this.#links.getCounts();
    }

    /** The bytes every open direction holds, each below its bound plus one read. */
    getHeldBytes(): number {
        return [...this.#connections]
            .reduce(
                (bytes, { toUpstream, toClient }) => bytes + toUpstream.getHeldBytes() + toClient.getHeldBytes(),
                0
            );
    }

    /**
     * Stops listening and closes every connection at once, forgetting what it holds; resolves when the port is
     * free. Bytes reach their destination before an end only when a side of the connection ends it.
     */
    async close(): Promise<void> {
        const closed = new Promise<void>((resolve) => this.#server.close(() => resolve()));
        for (const { client, upstream, toUpstream, toClient } of this.#connections) {
            toUpstream.discard();
            toClient.discard();
            client.destroy();
            upstream.destroy();
        }
        await closed;
    }

    #relayConnection(client: Socket): void {
        const { route, direction, timers } = this.#input;
        this.#acceptedConnectionCount += 1;
        const upstream = createConnection({ host: route.upstreamHost, port: route.upstreamPort, allowHalfOpen: true });
        // Without it a small write waits for the acknowledgement of the one before, which its receiver delays: a
        // wait of the relay's own sockets that the path it stands for does not have.
        client.setNoDelay(true);
        upstream.setNoDelay(true);
        const toUpstreamLinkName = `${this.#acceptedConnectionCount}:${TO_UPSTREAM_SEQUENCE_NAME}`;
        const toClientLinkName = `${this.#acceptedConnectionCount}:${TO_CLIENT_SEQUENCE_NAME}`;
        const connection: RelayedConnection = {
            client,
            upstream,
            toUpstream: new NetworkImpairmentStreamDirection({
                source: client,
                destination: upstream,
                linkName: toUpstreamLinkName,
                sequenceName: TO_UPSTREAM_SEQUENCE_NAME,
                links: this.#links,
                timers,
                config: direction
            }),
            toClient: new NetworkImpairmentStreamDirection({
                source: upstream,
                destination: client,
                linkName: toClientLinkName,
                sequenceName: TO_CLIENT_SEQUENCE_NAME,
                links: this.#links,
                timers,
                config: direction
            })
        };
        if (this.#stalled) {
            connection.toUpstream.stall();
            connection.toClient.stall();
        }
        this.#connections.add(connection);
        // A socket's error is followed by its close, which is what ends the other side.
        client.on('error', () => {});
        upstream.on('error', () => {});
        client.once('close', () => this.#retireDirection(connection, connection.toClient, toClientLinkName));
        upstream.once('close', () => this.#retireDirection(connection, connection.toUpstream, toUpstreamLinkName));
    }

    /** The direction into a socket that has closed can deliver nothing more. */
    #retireDirection(
        connection: RelayedConnection,
        direction: NetworkImpairmentStreamDirection,
        linkName: string
    ): void {
        direction.discard();
        this.#links.retireLink(linkName);
        if (connection.client.destroyed && connection.upstream.destroyed) {
            this.#connections.delete(connection);
        }
    }
}
