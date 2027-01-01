import { LatestRepository } from '../../cache/LatestRepository.ts';
import type { EdgeResendWaitPolicy } from './edge-delivery-policy.ts';

/** As many recipients as the largest room has, several times over, since a session that left is never told of. */
const MAX_RECIPIENTS = 2_048;

interface RecipientWait {
    /** Undefined until a confirmation was measured. */
    readonly roundTrip: { readonly smoothedMs: number; readonly variationMs: number; } | undefined;
    /** What the next copy waits; a miss doubles it, and only a new measurement takes it back. */
    readonly waitMs: number;
}

/**
 * How long a sender waits for each recipient's confirmation: its smoothed round trip plus four times its variation, as
 * SCTP does (RFC 9260, 6.3.1).
 */
export class EdgeRoundTrips {
    private readonly policy: EdgeResendWaitPolicy;
    private readonly waits = new LatestRepository<string, RecipientWait>({ maxEntries: MAX_RECIPIENTS });

    constructor(policy: EdgeResendWaitPolicy) {
        this.policy = policy;
    }

    getWaitMs(recipient: string): number {
        return this.waits.read(recipient)?.waitMs ?? this.policy.initialMs;
    }

    acceptRoundTrip(recipient: string, measuredMs: number): void {
        const roundTripMs = Math.max(0, measuredMs);
        const known = this.waits.read(recipient)?.roundTrip;
        const roundTrip = known === undefined
            ? { smoothedMs: roundTripMs, variationMs: roundTripMs / 2 }
            : {
                smoothedMs: known.smoothedMs * 7 / 8 + roundTripMs / 8,
                variationMs: known.variationMs * 3 / 4 + Math.abs(known.smoothedMs - roundTripMs) / 4
            };
        this.waits.set(recipient, {
            roundTrip,
            waitMs: this.toBoundedMs(roundTrip.smoothedMs + 4 * roundTrip.variationMs)
        });
    }

    /** `waitedMs` ran out for the recipient. Several messages that waited alike double a wait once. */
    acceptMiss(recipient: string, waitedMs: number): void {
        const waitMs = Math.max(this.getWaitMs(recipient), this.toBoundedMs(2 * waitedMs));
        this.waits.set(recipient, { roundTrip: this.waits.read(recipient)?.roundTrip, waitMs });
    }

    /** In whole milliseconds, the only times that the page's shared engine takes. */
    private toBoundedMs(waitMs: number): number {
        return Math.min(this.policy.maxMs, Math.max(this.policy.minMs, Math.ceil(waitMs)));
    }
}
