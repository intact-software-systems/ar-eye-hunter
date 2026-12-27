import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { NetworkImpairmentHeldUnits } from '../../../../../packages/shared-test/network-impairment/network-impairment-held-units.ts';
import { NetworkImpairmentRelayLinks } from '../../../../../packages/shared-test/network-impairment/network-impairment-relay-links.ts';
import { NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES } from '../../../../../packages/shared-test/network-impairment/network-impairment-stream-relay.ts';
import { UNIMPAIRED_NETWORK } from '../../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { computeAlmSevereImpairmentTimeline } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereConditionName
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import type { AlmSevereRelayImpairments } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/to-alm-severe-relay-impairments.ts';
import type { VirtualClock } from './virtual-clock.ts';

/** What a path between two programs of one machine takes, in one direction. */
const LOOPBACK_MS = 0.1;
/**
 * The round trips that the pages' own heartbeats measured in four browser runs of 7 pages: twenty equal shares of 486.
 * The server refuses one that rounds to 0, so without them its planner weighs no link. Part of each is the pages' own work, on one machine.
 */
const PAGE_ROUND_TRIPS_MS = [
    1,
    1.2,
    1.3,
    1.4,
    1.5,
    1.6,
    1.7,
    1.8,
    1.8,
    1.9,
    1.9,
    2,
    2.1,
    2.2,
    2.5,
    2.8,
    3.8,
    6.2,
    10.8,
    18.7
];
/** A link is named by its two connections, as `p1/3>p2/7`: the pages without them. */
const CONNECTION_NUMBERS = /\/\d+/g;

/**
 * As the trial's stream relay names them: each connection has two links of its own, and every link of a direction
 * follows the one seeded sequence of that direction from its beginning.
 */
const TO_SERVER_SEQUENCE_NAME = 'client>upstream';
const TO_PAGE_SEQUENCE_NAME = 'upstream>client';

export interface SimulatedDatagram {
    /** The direction it belongs to; each has a seeded sequence of its own, as on the trial's relay. */
    readonly linkName: string;
    readonly sizeBytes: number;
    readonly arrive: () => void;
}

/** One direction of one TCP connection: nothing is lost and nothing overtakes. */
export interface SimulatedStream {
    write(sizeBytes: number, arrive: () => void): void;
    /** What was written and has not arrived. */
    getHeldBytes(): number;
}

/** One TCP connection of a page to the server. */
export interface SimulatedTcpConnection {
    readonly toServer: SimulatedStream;
    readonly toPage: SimulatedStream;
    /** The page ends it: what it wrote before still arrives, and nothing comes back. */
    close(): void;
}

interface HeldWrite {
    readonly sizeBytes: number;
    readonly arrive: () => void;
}

/**
 * The network between the pages and to the server. Its impairments, their stalls and their seeds are those of the
 * trial's two relays, computed by the same code; only the packets are simulated.
 */
export class SimulatedNetwork {
    private readonly clock: VirtualClock;
    private readonly timers: Timers;
    private readonly datagramLinks = createLinks('datagram');
    private readonly streamLinks = createLinks('stream');
    private readonly streams = new Set<HeldStream>();
    private tcpConnectionCount = 0;
    private readonly cutWays = new Set<string>();
    private isStalled = false;
    private isImpaired = false;
    /** Raised by each stall: a datagram under way then is lost. */
    private stallCount = 0;
    private drawRoundTrip: (() => number) | undefined;
    private readonly lastArrivalAtMs = new Map<string, number>();
    private readonly heldDatagrams: NetworkImpairmentHeldUnits<() => void>;

    constructor(clock: VirtualClock) {
        this.clock = clock;
        this.timers = { nowMs: () => clock.nowMs(), schedule: (run, delayMs) => clock.schedule(delayMs, run) };
        this.heldDatagrams = new NetworkImpairmentHeldUnits(this.timers, (arrive) => arrive());
    }

    getIsImpaired(): boolean {
        return this.isImpaired || this.cutWays.size > 0;
    }

    /** While nothing is impaired, a datagram and its answer take together what the pages of the browser runs measured. */
    takeMeasuredRoundTrips(seed: number): void {
        this.drawRoundTrip = createSeededRandom(seed);
    }

    startCondition(name: AlmSevereConditionName, seed: number, longestMs: number): void {
        const condition = createAlmSevereConditions(getAlmSevereEntryLimitOfBuild())
            .find((candidate) => candidate.name === name)!;
        for (const change of computeAlmSevereImpairmentTimeline({ condition, runSeed: seed, badPhaseMs: longestMs })) {
            this.clock.schedule(change.offsetMs, () => {
                if (change.kind === 'stall') {
                    this.stall();
                }
                else {
                    this.impair(change.impairment);
                    this.isImpaired = change.kind !== 'restore';
                }
            });
        }
    }

    /** Until the next impairment every datagram is lost, and every stream holds what is written. */
    stall(): void {
        this.isStalled = true;
        this.isImpaired = true;
        this.stallCount += 1;
        this.streams.forEach((stream) => stream.stall());
    }

    /** Applies to everything from now on, and ends a stall. */
    impair({ datagram, stream }: AlmSevereRelayImpairments): void {
        this.isStalled = false;
        this.isImpaired = true;
        this.datagramLinks.setImpairment(datagram);
        this.streamLinks.setImpairment(stream);
        this.streams.forEach((held) => held.resume());
    }

    /** Between its start and its stop every datagram between two pages is lost, those of a new connection too. */
    createPageCut(left: string, right: string): { readonly start: () => void; readonly stop: () => void; } {
        const ways = [`${left}>${right}`, `${right}>${left}`];
        return {
            start: () => ways.forEach((way) => this.cutWays.add(way)),
            stop: () => ways.forEach((way) => this.cutWays.delete(way))
        };
    }

    sendDatagram({ linkName, sizeBytes, arrive }: SimulatedDatagram): void {
        if (this.isStalled || this.cutWays.has(linkName.replace(CONNECTION_NUMBERS, ''))) {
            return;
        }
        if (!this.isImpaired) {
            if (this.drawRoundTrip === undefined) {
                this.clock.schedule(LOOPBACK_MS, arrive);
            }
            else {
                this.holdForRoundTrip(linkName, arrive, this.drawRoundTrip);
            }
            return;
        }
        const arrivalMs = this.clock.nowMs();
        const decision = this.datagramLinks.getLink(linkName, linkName).scheduleUnit({ sizeBytes, arrivalMs });
        if (decision.kind === 'release') {
            const stallCount = this.stallCount;
            this.clock.schedule(decision.releaseAtMs - arrivalMs, () => {
                if (stallCount === this.stallCount) {
                    arrive();
                }
            });
        }
    }

    /** None overtakes another of its link. */
    private holdForRoundTrip(linkName: string, arrive: () => void, drawRoundTrip: () => number): void {
        const [from, to] = linkName.split('>');
        // Wholly on one of the two ways: the sum of two draws would have another spread.
        const wayMs = from! < to!
            ? PAGE_ROUND_TRIPS_MS[Math.floor(drawRoundTrip() * PAGE_ROUND_TRIPS_MS.length)]! - LOOPBACK_MS
            : LOOPBACK_MS;
        const arrivalAtMs = Math.max(this.clock.nowMs() + wayMs, this.lastArrivalAtMs.get(linkName) ?? 0);
        this.lastArrivalAtMs.set(linkName, arrivalAtMs);
        this.heldDatagrams.hold(arrive, arrivalAtMs);
    }

    openTcpConnection(): SimulatedTcpConnection {
        this.tcpConnectionCount += 1;
        const toServer = this.openStream(TO_SERVER_SEQUENCE_NAME);
        const toPage = this.openStream(TO_PAGE_SEQUENCE_NAME);
        return {
            toServer,
            toPage,
            close: () => {
                toServer.endWriting();
                toPage.discard();
            }
        };
    }

    private openStream(sequenceName: string): HeldStream {
        const linkName = `${this.tcpConnectionCount}:${sequenceName}`;
        const stream = new HeldStream({
            timers: this.timers,
            isStalled: this.isStalled,
            computeReleaseAtMs: (sizeBytes) => this.computeStreamReleaseAtMs(linkName, sequenceName, sizeBytes),
            onRetired: () => {
                this.streams.delete(stream);
                this.streamLinks.retireLink(linkName);
            }
        });
        this.streams.add(stream);
        return stream;
    }

    /** When the last segment is through: each takes a delay of its own, and none overtakes. */
    private computeStreamReleaseAtMs(linkName: string, sequenceName: string, sizeBytes: number): number {
        const arrivalMs = this.clock.nowMs();
        const link = this.streamLinks.getLink(linkName, sequenceName);
        let releaseAtMs = arrivalMs;
        for (let sent = 0; sent < sizeBytes; sent += NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES) {
            const segmentBytes = Math.min(NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES, sizeBytes - sent);
            const decision = link.scheduleUnit({ sizeBytes: segmentBytes, arrivalMs });
            if (decision.kind !== 'release') {
                throw new Error('A stream link dropped bytes');
            }
            releaseAtMs = decision.releaseAtMs;
        }
        return releaseAtMs + LOOPBACK_MS;
    }
}

class HeldStream implements SimulatedStream {
    private readonly input: {
        readonly timers: Timers;
        readonly isStalled: boolean;
        readonly computeReleaseAtMs: (sizeBytes: number) => number;
        /** It carries nothing any more. May be told again. */
        readonly onRetired: () => void;
    };
    private readonly scheduled: NetworkImpairmentHeldUnits<HeldWrite>;
    private readonly stalled: HeldWrite[] = [];
    private isStalled: boolean;
    private hasWriterEnded = false;
    private heldBytes = 0;
    private lastReleaseAtMs = -Infinity;

    constructor(input: HeldStream['input']) {
        this.input = input;
        this.isStalled = input.isStalled;
        this.scheduled = new NetworkImpairmentHeldUnits(input.timers, ({ sizeBytes, arrive }) => {
            this.heldBytes -= sizeBytes;
            arrive();
            this.retireWhenEmpty();
        });
    }

    write(sizeBytes: number, arrive: () => void): void {
        if (!this.hasWriterEnded) {
            this.heldBytes += sizeBytes;
            this.offer({ sizeBytes, arrive });
        }
    }

    endWriting(): void {
        if (!this.hasWriterEnded) {
            this.hasWriterEnded = true;
            this.retireWhenEmpty();
        }
    }

    discard(): void {
        this.scheduled.discard();
        this.stalled.splice(0);
        this.heldBytes = 0;
        this.endWriting();
    }

    getHeldBytes(): number {
        return this.heldBytes;
    }

    stall(): void {
        this.isStalled = true;
        this.stalled.push(...this.scheduled.takeAll());
    }

    resume(): void {
        const held = [...this.scheduled.takeAll(), ...this.stalled.splice(0)];
        this.isStalled = false;
        this.lastReleaseAtMs = -Infinity;
        held.forEach((write) => this.offer(write));
    }

    private retireWhenEmpty(): void {
        if (this.hasWriterEnded && this.heldBytes === 0) {
            this.input.onRetired();
        }
    }

    private offer(write: HeldWrite): void {
        if (this.isStalled) {
            this.stalled.push(write);
            return;
        }
        this.lastReleaseAtMs = Math.max(this.lastReleaseAtMs, this.input.computeReleaseAtMs(write.sizeBytes));
        this.scheduled.hold(write, this.lastReleaseAtMs);
    }
}

function createLinks(kind: 'datagram' | 'stream'): NetworkImpairmentRelayLinks {
    return NetworkImpairmentRelayLinks.create(kind, UNIMPAIRED_NETWORK).fold(
        (issues) => {
            throw new Error(issues.join('; '));
        },
        (links) => links
    );
}
