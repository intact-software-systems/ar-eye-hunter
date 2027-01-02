import { LatestRepository } from '../../cache/LatestRepository.ts';
import type { EdgeResendWaitPolicy } from './edge-delivery-policy.ts';

/** As many recipients as the largest room has, several times over, since a session that left is never told of. */
const MAX_RECIPIENTS = 2_048;

interface RoundTrip {
    readonly smoothedMs: number;
    readonly variationMs: number;
}

interface RecipientWait {
    /** Undefined until a confirmation was measured. */
    readonly roundTrip: RoundTrip | undefined;
    /** What the next copy waits; a miss doubles it, and only a new measurement takes it back. */
    readonly waitMs: number;
}

/**
 * How long a sender waits for each recipient's confirmation: its smoothed round trip plus four times its variation, as
 * SCTP does (RFC 9260, 6.3.1). For one that was not measured yet, the round trips to all the others say it.
 */
export class EdgeRoundTrips {
    private readonly policy: EdgeResendWaitPolicy;
    private readonly waits = new LatestRepository<string, RecipientWait>({ maxEntries: MAX_RECIPIENTS });
    /** Of every measurement, whoever it is of. Undefined until the first. */
    private pageRoundTrip: RoundTrip | undefined;

    constructor(policy: EdgeResendWaitPolicy) {
        this.policy = policy;
    }

    getWaitMs(recipient: string): number {
        const known = this.waits.read(recipient);
        return known?.roundTrip === undefined ? Math.max(known?.waitMs ?? 0, this.getPageWaitMs()) : known.waitMs;
    }

    /** What the measurements alone say, of the recipient or else of the page; undefined before the first. */
    getMeasuredWaitMs(recipient: string): number | undefined {
        const roundTrip = this.waits.read(recipient)?.roundTrip ?? this.pageRoundTrip;
        return roundTrip && this.toWaitMs(roundTrip);
    }

    acceptRoundTrip(recipient: string, measuredMs: number): void {
        const roundTrip = toRoundTripWith(this.waits.read(recipient)?.roundTrip, measuredMs);
        this.waits.set(recipient, { roundTrip, waitMs: this.toWaitMs(roundTrip) });
        this.pageRoundTrip = toRoundTripWith(this.pageRoundTrip, measuredMs);
    }

    /**
     * `waitedMs` ran out for the recipient. Several messages that waited alike double a wait once. Silence never makes it
     * longer than the first wait: after an outage of a few seconds the next message would have one try left in its time.
     */
    acceptMiss(recipient: string, waitedMs: number): void {
        const waitMs = Math.max(this.getWaitMs(recipient), Math.min(this.policy.initialMs, 2 * waitedMs));
        this.waits.set(recipient, { roundTrip: this.waits.read(recipient)?.roundTrip, waitMs });
    }

    private getPageWaitMs(): number {
        return this.pageRoundTrip === undefined ? this.policy.initialMs : this.toWaitMs(this.pageRoundTrip);
    }

    private toWaitMs({ smoothedMs, variationMs }: RoundTrip): number {
        return this.toBoundedMs(smoothedMs + 4 * variationMs);
    }

    /** In whole milliseconds, the only times that the page's shared engine takes. */
    private toBoundedMs(waitMs: number): number {
        return Math.min(this.policy.maxMs, Math.max(this.policy.minMs, Math.ceil(waitMs)));
    }
}

function toRoundTripWith(known: RoundTrip | undefined, measuredMs: number): RoundTrip {
    return known === undefined
        ? { smoothedMs: measuredMs, variationMs: measuredMs / 2 }
        : {
            smoothedMs: known.smoothedMs * 7 / 8 + measuredMs / 8,
            variationMs: known.variationMs * 3 / 4 + Math.abs(known.smoothedMs - measuredMs) / 4
        };
}
