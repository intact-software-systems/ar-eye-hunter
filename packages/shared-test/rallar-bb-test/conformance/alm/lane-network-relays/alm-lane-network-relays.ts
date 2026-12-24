import { Either } from '@shared/resilience/Either.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';

import type { NetworkImpairmentLinkKind } from '../../../../network-impairment/create-network-impairment-link.ts';
import { NetworkImpairmentDatagramRelay } from '../../../../network-impairment/network-impairment-datagram-relay.ts';
import type { NetworkImpairmentRelayCounts } from '../../../../network-impairment/network-impairment-relay-links.ts';
import type { NetworkImpairmentStreamDirection } from '../../../../network-impairment/network-impairment-stream-direction.ts';
import {
    NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES,
    NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES,
    NetworkImpairmentStreamRelay
} from '../../../../network-impairment/network-impairment-stream-relay.ts';
import type { NetworkImpairment } from '../../../../network-impairment/network-impairment.ts';
import { RelayedPeerEndpoints } from '../../../../network-impairment/relayed-peer-connections/relayed-peer-endpoints.ts';
import type { AlmLaneNetworkRelayParameters } from './decode-alm-lane-network-relay-parameters.ts';
import type {
    AlmLaneNetworkRelayCounts,
    AlmLaneNetworkRelayTraffic
} from './validate-alm-lane-network-relay-traffic.ts';

export namespace AlmLaneNetworkRelays {
    export interface OpenInput {
        readonly parameters: AlmLaneNetworkRelayParameters;
        /** An elapsed clock and its timers, for both relays and for every wait for a page's registration. */
        readonly timers: Timers;
        /** The wall clock the pages share, in epoch milliseconds: the time of a change is read from it. */
        readonly nowEpochMs: () => number;
        /**
         * How long a UDP port waits for its page's registration before it gets a fallback owner: its packets at the
         * datagram relay, and a candidate another page was handed at the peer endpoints.
         */
        readonly registrationWaitMs: number;
        readonly streamDirection: NetworkImpairmentStreamDirection.Config;
    }

    /** The relay that could not open, and why: the port it listens on is taken, or its impairment was refused. */
    export interface OpenFailure {
        readonly relay: NetworkImpairmentLinkKind;
        readonly reason: string;
    }

    /** A relay made to do something else while the run goes on. */
    export interface Change {
        readonly changedAtEpochMs: number;
        /**
         * What each relay had carried up to the change since its own impairment was last set. Only setting a relay's
         * impairment starts its counts again: a stall does not, nor does a change to the other relay, so the traffic
         * of a stall and of the restore after it overlap.
         */
        readonly trafficBefore: AlmLaneNetworkRelayTraffic;
    }
}

const LOOPBACK_ADDRESS = '127.0.0.1';
/** A registration crosses one browser binding in milliseconds; five seconds is for a machine that holds it up. */
const DEFAULT_REGISTRATION_WAIT_MS = 5000;

/**
 * The two relays of one lane family run (D1318), from before its first page opens until after its last has closed.
 * The stream relay listens on the port the pages are given as the API's and passes each connection on to the port the
 * API listens on. The datagram relay stands in for the UDP ports of the pages' peer connections, which
 * `initRelayedPeerConnections` rewrites each candidate to with `getPeerEndpoints()`; a browser context without it
 * sends its RTC traffic past the relay.
 */
export class AlmLaneNetworkRelays {
    readonly #input: AlmLaneNetworkRelays.OpenInput;
    readonly #streamRelay: NetworkImpairmentStreamRelay;
    readonly #datagramRelay: NetworkImpairmentDatagramRelay;
    readonly #peerEndpoints: RelayedPeerEndpoints;
    #applied: Record<NetworkImpairmentLinkKind, NetworkImpairment | 'stalled'>;

    private constructor(
        input: AlmLaneNetworkRelays.OpenInput,
        streamRelay: NetworkImpairmentStreamRelay,
        datagramRelay: NetworkImpairmentDatagramRelay
    ) {
        this.#input = input;
        this.#streamRelay = streamRelay;
        this.#datagramRelay = datagramRelay;
        this.#peerEndpoints = new RelayedPeerEndpoints({
            relay: datagramRelay,
            timers: input.timers,
            registrationWaitMs: input.registrationWaitMs
        });
        this.#applied = { stream: input.parameters.stream, datagram: input.parameters.datagram };
    }

    /** Both relays open on the loopback address; left opened neither. */
    static async open(
        input: AlmLaneNetworkRelays.OpenInput
    ): Promise<Either<AlmLaneNetworkRelays.OpenFailure, AlmLaneNetworkRelays>> {
        const { parameters, timers } = input;
        return await NetworkImpairmentDatagramRelay
            .create({ impairment: parameters.datagram, timers, ownerWaitMs: input.registrationWaitMs })
            .fold<Promise<Either<AlmLaneNetworkRelays.OpenFailure, AlmLaneNetworkRelays>>>(
                async (issues) => Either.ofLeft({ relay: 'datagram', reason: issues.join('; ') }),
                (datagramRelay) => AlmLaneNetworkRelays.#openBehindStreamRelay(input, datagramRelay)
            );
    }

    /** `open` on the machine's elapsed clock, timers and wall clock, with the relays' default bounds and waits. */
    static openDefault(
        parameters: AlmLaneNetworkRelayParameters
    ): Promise<Either<AlmLaneNetworkRelays.OpenFailure, AlmLaneNetworkRelays>> {
        return AlmLaneNetworkRelays.open({
            parameters,
            timers: createDefaultElapsedTimers(),
            nowEpochMs: () => Date.now(),
            registrationWaitMs: DEFAULT_REGISTRATION_WAIT_MS,
            streamDirection: {
                segmentBytes: NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES,
                maxHeldBytes: NETWORK_IMPAIRMENT_STREAM_MAX_HELD_BYTES
            }
        });
    }

    static async #openBehindStreamRelay(
        input: AlmLaneNetworkRelays.OpenInput,
        datagramRelay: NetworkImpairmentDatagramRelay
    ): Promise<Either<AlmLaneNetworkRelays.OpenFailure, AlmLaneNetworkRelays>> {
        const { parameters } = input;
        const streamRelay = await NetworkImpairmentStreamRelay.open({
            impairment: parameters.stream,
            route: {
                listenHost: LOOPBACK_ADDRESS,
                listenPort: parameters.relayListenPort,
                upstreamHost: LOOPBACK_ADDRESS,
                upstreamPort: parameters.apiListenPort
            },
            direction: input.streamDirection,
            timers: input.timers
        });
        return streamRelay.mapBoth(
            (failure) => ({
                relay: 'stream' as const,
                reason: failure.kind === 'listen-failed'
                    ? `port ${parameters.relayListenPort} did not open: ${failure.cause.message}`
                    : failure.issues.join('; ')
            }),
            (opened) => new AlmLaneNetworkRelays(input, opened, datagramRelay)
        );
    }

    /** What every browser context of the run is given, so its peer connections send through the datagram relay. */
    getPeerEndpoints(): RelayedPeerEndpoints {
        return this.#peerEndpoints;
    }

    /**
     * Replaces what one relay does to its traffic from now on and ends its stall: what it still holds goes on under
     * the new impairment, as the relay states. Right is the time of the change and the traffic up to it, because the
     * relay's counts start again; left names every issue of a refused impairment, which changes nothing.
     */
    setImpairment(
        relay: NetworkImpairmentLinkKind,
        impairment: NetworkImpairment
    ): Either<readonly string[], AlmLaneNetworkRelays.Change> {
        const change = this.#readChange();
        const replaced = relay === 'stream'
            ? this.#streamRelay.setImpairment(impairment)
            : this.#datagramRelay.setImpairment(impairment);
        if (replaced.left !== undefined) {
            return Either.ofLeft(replaced.left);
        }
        this.#applied = { ...this.#applied, [relay]: impairment };
        return Either.ofRight(change);
    }

    /**
     * Makes one relay pass nothing until its impairment is next set: the stream relay holds bytes and pushes back
     * on both senders, the datagram relay drops every packet. The counts go on from where they were. Answers the
     * time of the change and the traffic up to it.
     */
    stall(relay: NetworkImpairmentLinkKind): AlmLaneNetworkRelays.Change {
        const change = this.#readChange();
        if (relay === 'stream') {
            this.#streamRelay.stall();
        }
        else {
            this.#datagramRelay.stall();
        }
        this.#applied = { ...this.#applied, [relay]: 'stalled' };
        return change;
    }

    /**
     * What the relays carried since each one's impairment was last set. A stream link is named only while its
     * connection is open.
     */
    getTraffic(): AlmLaneNetworkRelayTraffic {
        const datagramCounts = this.#datagramRelay.getCounts();
        return {
            parameters: this.#input.parameters,
            stream: toCountsRecord(this.#applied.stream, this.#streamRelay.getCounts()),
            datagram: {
                ...toCountsRecord(this.#applied.datagram, datagramCounts),
                stallDropped: datagramCounts.stallDropped
            },
            standInOwnerLabels: this.#peerEndpoints.getStandIns().map(({ ownerLabel }) => ownerLabel),
            firstSeenOwnerLabels: this.#datagramRelay.getFirstSeenOwnerLabels(),
            standInFailures: this.#peerEndpoints.getStandInFailures().map(toStandInFailureText)
        };
    }

    /**
     * Closes both relays with whatever they hold and ends every wait for a registration; resolves when their ports
     * are free and no timer of theirs is armed.
     */
    async close(): Promise<void> {
        this.#peerEndpoints.close();
        await Promise.all([this.#streamRelay.close(), this.#datagramRelay.close()]);
    }

    #readChange(): AlmLaneNetworkRelays.Change {
        return { changedAtEpochMs: this.#input.nowEpochMs(), trafficBefore: this.getTraffic() };
    }
}

function toCountsRecord(
    applied: NetworkImpairment | 'stalled',
    counts: NetworkImpairmentRelayCounts
): AlmLaneNetworkRelayCounts {
    return { applied, total: counts.total, byLinkName: Object.fromEntries(counts.byLinkName) };
}

function toStandInFailureText(failure: NetworkImpairmentDatagramRelay.StandInFailure): string {
    switch (failure.kind) {
        case 'relay-closed':
            return 'the relay had closed';
        case 'real-host-not-ipv4':
            return `${failure.realHost} is not an IPv4 address`;
        case 'bind-failed':
            return `its stand-in did not bind: ${failure.cause.message}`;
    }
}
