export interface EdgeWaitPolicy {
    /** Before the first measurement of a recipient. */
    readonly initialMs: number;
    readonly minMs: number;
    readonly maxMs: number;
}

interface RecipientWait {
    /** Undefined until a confirmation was measured. */
    readonly roundTrip: { readonly smoothedMs: number; readonly variationMs: number; } | undefined;
    /** What the next copy waits; a miss doubles it, and only a new measurement takes it back. */
    readonly waitMs: number;
}

/**
 * How long a sender waits for each recipient's confirmation: its smoothed round trip plus four times its variation, as
 * SCTP does (RFC 9260, 6.3.1). With all three waits alike it is a fixed wait.
 */
export class EdgeRoundTrips {
    private readonly policy: EdgeWaitPolicy;
    private readonly waits = new Map<string, RecipientWait>();

    constructor(policy: EdgeWaitPolicy) {
        this.policy = policy;
    }

    /** The longest wait of these recipients, since one frame goes to all of them. */
    readWaitMs(recipients: Iterable<string>): number {
        const waitsMs = [...recipients].map((recipient) => this.waits.get(recipient)?.waitMs ?? this.policy.initialMs);
        return Math.max(this.policy.minMs, ...waitsMs);
    }

    acceptRoundTrip(recipient: string, roundTripMs: number): void {
        const known = this.waits.get(recipient)?.roundTrip;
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

    /** `waitedMs` ran out for these recipients. Several messages that waited alike double a wait once. */
    acceptMiss(recipients: Iterable<string>, waitedMs: number): void {
        for (const recipient of recipients) {
            const known = this.waits.get(recipient);
            const waitMs = Math.max(known?.waitMs ?? this.policy.initialMs, this.toBoundedMs(2 * waitedMs));
            this.waits.set(recipient, { roundTrip: known?.roundTrip, waitMs });
        }
    }

    /** Forgets everybody who is not in the room. */
    keepOnly(present: ReadonlySet<string>): void {
        for (const recipient of this.waits.keys()) {
            if (!present.has(recipient)) {
                this.waits.delete(recipient);
            }
        }
    }

    /** In whole milliseconds, the only times that the page's shared engine takes. */
    private toBoundedMs(waitMs: number): number {
        return Math.min(this.policy.maxMs, Math.max(this.policy.minMs, Math.ceil(waitMs)));
    }
}
