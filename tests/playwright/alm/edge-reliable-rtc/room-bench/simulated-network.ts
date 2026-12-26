import type { Timers } from '@shared/resilience/timers.ts';

import { NetworkImpairmentHeldUnits } from '../../../../../packages/shared-test/network-impairment/network-impairment-held-units.ts';
import { NetworkImpairmentRelayLinks } from '../../../../../packages/shared-test/network-impairment/network-impairment-relay-links.ts';
import { NETWORK_IMPAIRMENT_STREAM_SEGMENT_BYTES } from '../../../../../packages/shared-test/network-impairment/network-impairment-stream-relay.ts';
import {
    UNIMPAIRED_NETWORK,
    type NetworkImpairment
} from '../../../../../packages/shared-test/network-impairment/network-impairment.ts';
import { computeAlmSevereImpairmentTimeline } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import {
    createAlmSevereConditions,
    type AlmSevereConditionName
} from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '../../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import type { VirtualClock } from './virtual-clock.ts';

/** What a path between two programs of one machine takes, in one direction. */
const LOOPBACK_MS = 0.1;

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
    private isStalled = false;
    private isImpaired = false;
    /** Raised by each stall: a datagram under way then is lost. */
    private stallCount = 0;

    constructor(clock: VirtualClock) {
        this.clock = clock;
        this.timers = { nowMs: () => clock.nowMs(), schedule: (run, delayMs) => clock.schedule(delayMs, run) };
    }

    getIsImpaired(): boolean {
        return this.isImpaired;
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
                    this.impair(change.impairment.datagram, change.impairment.stream, change.kind !== 'restore');
                }
            });
        }
    }

    sendDatagram({ linkName, sizeBytes, arrive }: SimulatedDatagram): void {
        if (this.isStalled) {
            return;
        }
        if (!this.isImpaired) {
            this.clock.schedule(LOOPBACK_MS, arrive);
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

    openStream(linkName: string): SimulatedStream {
        const stream = new HeldStream({
            timers: this.timers,
            isStalled: this.isStalled,
            computeReleaseAtMs: (sizeBytes) => this.computeStreamReleaseAtMs(linkName, sizeBytes)
        });
        this.streams.add(stream);
        return stream;
    }

    closeStream(stream: SimulatedStream): void {
        this.streams.delete(stream as HeldStream);
    }

    /** When the last segment is through: each takes a delay of its own, and none overtakes. */
    private computeStreamReleaseAtMs(linkName: string, sizeBytes: number): number {
        const arrivalMs = this.clock.nowMs();
        const link = this.streamLinks.getLink(linkName, linkName);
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

    private stall(): void {
        this.isStalled = true;
        this.stallCount += 1;
        this.streams.forEach((stream) => stream.stall());
    }

    private impair(datagram: NetworkImpairment, stream: NetworkImpairment, isImpaired: boolean): void {
        this.isStalled = false;
        this.isImpaired = isImpaired;
        this.datagramLinks.setImpairment(datagram);
        this.streamLinks.setImpairment(stream);
        this.streams.forEach((held) => held.resume());
    }
}

class HeldStream implements SimulatedStream {
    private readonly input: {
        readonly timers: Timers;
        readonly isStalled: boolean;
        readonly computeReleaseAtMs: (sizeBytes: number) => number;
    };
    private readonly scheduled: NetworkImpairmentHeldUnits<HeldWrite>;
    private readonly stalled: HeldWrite[] = [];
    private isStalled: boolean;
    private heldBytes = 0;
    private lastReleaseAtMs = -Infinity;

    constructor(input: HeldStream['input']) {
        this.input = input;
        this.isStalled = input.isStalled;
        this.scheduled = new NetworkImpairmentHeldUnits(input.timers, ({ sizeBytes, arrive }) => {
            this.heldBytes -= sizeBytes;
            arrive();
        });
    }

    write(sizeBytes: number, arrive: () => void): void {
        this.heldBytes += sizeBytes;
        this.offer({ sizeBytes, arrive });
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
