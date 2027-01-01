import type { NarrowResendWaitPolicy } from '../../alm/outbound/narrow-resend/narrow-resend-setting.ts';

interface RecipientWait {
    /** Undefined until a confirmation was measured. */
    readonly roundTrip: { readonly smoothedMs: number; readonly variationMs: number; } | undefined;
    readonly waitMs: number;
}

/**
 * How long a sender waits for each recipient's confirmation: its smoothed round trip plus four times its variation, as
 * SCTP does (RFC 9260, 6.3.1). A miss doubles it, and only a new measurement takes it back.
 */
export class RtcReceiptWaits {
    readonly #policy: NarrowResendWaitPolicy;
    readonly #waits = new Map<string, RecipientWait>();

    constructor(policy: NarrowResendWaitPolicy) {
        this.#policy = policy;
    }

    /** The longest wait of these recipients, since one frame goes to all of them. */
    readWaitMs(recipientPeerIds: readonly string[]): number {
        const { initialMs, minMs } = this.#policy;
        return Math.max(minMs, ...recipientPeerIds.map((peerId) => this.#waits.get(peerId)?.waitMs ?? initialMs));
    }

    acceptRoundTrip(recipientPeerId: string, roundTripMs: number): void {
        const known = this.#waits.get(recipientPeerId)?.roundTrip;
        const roundTrip = known === undefined
            ? { smoothedMs: roundTripMs, variationMs: roundTripMs / 2 }
            : {
                smoothedMs: known.smoothedMs * 7 / 8 + roundTripMs / 8,
                variationMs: known.variationMs * 3 / 4 + Math.abs(known.smoothedMs - roundTripMs) / 4
            };
        this.#waits.set(recipientPeerId, {
            roundTrip,
            waitMs: this.#toBoundedMs(roundTrip.smoothedMs + 4 * roundTrip.variationMs)
        });
    }

    /** `waitedMs` ran out for these recipients. Several messages that waited alike double a wait once. */
    acceptMiss(recipientPeerIds: readonly string[], waitedMs: number): void {
        for (const peerId of recipientPeerIds) {
            const known = this.#waits.get(peerId);
            const waitMs = Math.max(known?.waitMs ?? this.#policy.initialMs, this.#toBoundedMs(2 * waitedMs));
            this.#waits.set(peerId, { roundTrip: known?.roundTrip, waitMs });
        }
    }

    /** Forgets everybody who is not in the room. */
    keepOnly(presentPeerIds: ReadonlySet<string>): void {
        for (const peerId of this.#waits.keys()) {
            if (!presentPeerIds.has(peerId)) {
                this.#waits.delete(peerId);
            }
        }
    }

    #toBoundedMs(waitMs: number): number {
        return Math.min(this.#policy.maxMs, Math.max(this.#policy.minMs, Math.ceil(waitMs)));
    }
}
