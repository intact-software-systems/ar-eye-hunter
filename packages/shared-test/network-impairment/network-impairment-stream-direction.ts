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
        readonly linkName: string;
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
 */
export class NetworkImpairmentStreamDirection {
    readonly #input: NetworkImpairmentStreamDirection.CreateInput;
    readonly #heldUnits: NetworkImpairmentHeldUnits<HeldStreamUnit>;
    #heldBytes = 0;
    #lastReleaseAtMs = -Infinity;
    #sourceClosed = false;
    #discarded = false;

    constructor(input: NetworkImpairmentStreamDirection.CreateInput) {
        this.#input = input;
        this.#heldUnits = new NetworkImpairmentHeldUnits(input.timers, (unit) => this.#writeUnit(unit));
        input.source.on('data', (read: Buffer) => this.#holdRead(read));
        input.source.once('end', () => this.#holdSourceEnd('end'));
        input.source.once('close', () => this.#holdSourceEnd('close'));
    }

    getHeldBytes(): number {
        return this.#heldBytes;
    }

    /** Forgets what is held and ignores what the source still sends: the destination can take no more. */
    discard(): void {
        this.#discarded = true;
        this.#heldBytes = 0;
        this.#heldUnits.discard();
        this.#input.source.resume();
    }

    #holdRead(read: Buffer): void {
        if (this.#discarded) {
            return;
        }
        const { links, linkName, config, timers, source } = this.#input;
        const arrivalMs = timers.nowMs();
        this.#heldBytes += read.length;
        for (let offset = 0; offset < read.length; offset += config.segmentBytes) {
            const segment = read.subarray(offset, offset + config.segmentBytes);
            const decision = links.getLink(linkName).scheduleUnit({ sizeBytes: segment.length, arrivalMs });
            if (decision.kind !== 'release') {
                throw new Error(`The stream link ${linkName} dropped a segment (${decision.reason}).`);
            }
            // A link that began after a replaced impairment knows nothing of the bytes held before it, so the
            // direction keeps a later byte from being written before an earlier one.
            this.#lastReleaseAtMs = Math.max(this.#lastReleaseAtMs, decision.releaseAtMs);
            this.#heldUnits.hold(segment, this.#lastReleaseAtMs);
        }
        if (this.#heldBytes >= config.maxHeldBytes) {
            source.pause();
        }
    }

    #holdSourceEnd(sourceEnd: 'end' | 'close'): void {
        this.#sourceClosed ||= sourceEnd === 'close';
        if (!this.#discarded) {
            this.#heldUnits.hold(sourceEnd, this.#lastReleaseAtMs);
        }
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
