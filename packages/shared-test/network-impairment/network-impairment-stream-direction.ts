import type { Socket } from 'node:net';

import type { Timers } from '@shared/resilience/timers.ts';

import { NetworkImpairmentHeldUnits } from './network-impairment-held-units.ts';
import type { NetworkImpairmentRelayLinks } from './network-impairment-relay-links.ts';

export namespace NetworkImpairmentStreamDirection {
    export interface Config {
        /** The most bytes offered to the link as one unit, so a cap meters a large read as a path would. */
        readonly segmentBytes: number;
        /**
         * The direction stops reading its source once it holds this many bytes, and reads again below it. It may
         * exceed the bound by the one read that reached it, which a socket keeps to 65,536 bytes.
         */
        readonly maxHeldBytes: number;
    }

    export interface CreateInput {
        readonly source: Socket;
        readonly destination: Socket;
        /** The name the link is counted under, which is this direction's alone. */
        readonly linkName: string;
        /** The name of the sequence the link follows, which it may share with the same direction of other connections. */
        readonly sequenceName: string;
        readonly links: NetworkImpairmentRelayLinks;
        readonly timers: Timers;
        readonly config: Config;
    }
}

/** What a direction holds in the order it must reach the destination: bytes, then the way its source ended. */
type HeldStreamUnit = Buffer | 'end' | 'close';

/**
 * The bytes one socket of a relayed connection sends to the other, under the link of that name. It reads the
 * source, offers each segment to the link at its arrival and writes it to the destination at the time the link
 * gave, in order.
 *
 * Held bytes are those read from the source that the destination's kernel has not yet taken. While the direction
 * holds its bound it does not read the source, so a slow link fills the sender's own buffers instead of this
 * process. The source's end is held behind its last byte: its half-close ends the destination, and its close, with
 * or without an error, closes the destination, each only after every byte held before it was written.
 *
 * While stalled the direction writes nothing: it holds what it reads up to its bound and then stops reading, so
 * the sender meets the backpressure of a path that carries nothing.
 *
 * A segment is out of the link's hands once it is written: when the destination reads slower than the link gives,
 * the segments written to its socket and not yet taken by its kernel, at most the bound and one read, are still
 * delivered during a stall and take no time from a new impairment. They count as held all the same. What
 * the kernel's own buffers hold comes on top, can be megabytes, and is not counted.
 */
export class NetworkImpairmentStreamDirection {
    readonly #input: NetworkImpairmentStreamDirection.CreateInput;
    /** What the link gave a time, in order. */
    readonly #scheduledUnits: NetworkImpairmentHeldUnits<HeldStreamUnit>;
    /** What a stall holds back from the link, in order. */
    readonly #stalledUnits: HeldStreamUnit[] = [];
    #stalled = false;
    #heldBytes = 0;
    #lastReleaseAtMs = -Infinity;
    #sourceClosed = false;
    #discarded = false;

    constructor(input: NetworkImpairmentStreamDirection.CreateInput) {
        this.#input = input;
        this.#scheduledUnits = new NetworkImpairmentHeldUnits(input.timers, (unit) => this.#writeUnit(unit));
        input.source.on('data', (read: Buffer) => this.#holdRead(read));
        input.source.once('end', () => this.#holdSourceEnd('end'));
        input.source.once('close', () => this.#holdSourceEnd('close'));
    }

    getHeldBytes(): number {
        return this.#heldBytes;
    }

    /** Holds back what has no time to be written at yet, and what is read from now on, until `reofferHeldUnits`. */
    stall(): void {
        this.#stalled = true;
        this.#stalledUnits.push(...this.#scheduledUnits.takeAll());
    }

    /**
     * Offers everything held to the link again, in order and as if it arrived now, and ends a stall. The relay
     * calls it once its links have a new impairment, so nothing keeps a time the replaced impairment gave it.
     */
    reofferHeldUnits(): void {
        const units = [...this.#scheduledUnits.takeAll(), ...this.#stalledUnits.splice(0)];
        this.#stalled = false;
        this.#lastReleaseAtMs = -Infinity;
        const arrivalMs = this.#input.timers.nowMs();
        for (const unit of units) {
            this.#offerUnit(unit, arrivalMs);
        }
    }

    /** Forgets what is held and ignores what the source still sends: the destination can take no more. */
    discard(): void {
        this.#discarded = true;
        this.#heldBytes = 0;
        this.#scheduledUnits.discard();
        this.#stalledUnits.length = 0;
        this.#input.source.resume();
    }

    #holdRead(read: Buffer): void {
        if (this.#discarded) {
            return;
        }
        const { config, timers, source } = this.#input;
        const arrivalMs = timers.nowMs();
        this.#heldBytes += read.length;
        for (let offset = 0; offset < read.length; offset += config.segmentBytes) {
            this.#offerUnit(read.subarray(offset, offset + config.segmentBytes), arrivalMs);
        }
        if (this.#heldBytes >= config.maxHeldBytes) {
            source.pause();
        }
    }

    #holdSourceEnd(sourceEnd: 'end' | 'close'): void {
        this.#sourceClosed ||= sourceEnd === 'close';
        if (!this.#discarded) {
            this.#offerUnit(sourceEnd, this.#input.timers.nowMs());
        }
    }

    /** A segment takes its time from the link; an end takes the time of the last segment before it. */
    #offerUnit(unit: HeldStreamUnit, arrivalMs: number): void {
        if (this.#stalled) {
            this.#stalledUnits.push(unit);
            return;
        }
        if (typeof unit !== 'string') {
            const { links, linkName, sequenceName } = this.#input;
            const decision = links.getLink(linkName, sequenceName).scheduleUnit({ sizeBytes: unit.length, arrivalMs });
            if (decision.kind !== 'release') {
                throw new Error(`The stream link ${linkName} dropped a segment (${decision.reason}).`);
            }
            this.#lastReleaseAtMs = decision.releaseAtMs;
        }
        this.#scheduledUnits.hold(unit, this.#lastReleaseAtMs);
    }

    #writeUnit(unit: HeldStreamUnit): void {
        const { destination } = this.#input;
        if (unit === 'end') {
            destination.end();
        }
        else if (unit === 'close') {
            destination.destroySoon();
        }
        else {
            destination.write(unit, () => this.#releaseHeldBytes(unit.length));
        }
    }

    /** Once the destination's kernel has taken a segment, or the destination has closed without taking it. */
    #releaseHeldBytes(byteCount: number): void {
        if (this.#discarded) {
            return;
        }
        this.#heldBytes -= byteCount;
        if (this.#heldBytes < this.#input.config.maxHeldBytes && !this.#sourceClosed) {
            this.#input.source.resume();
        }
    }
}
