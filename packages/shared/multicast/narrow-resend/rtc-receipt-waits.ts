import type { NarrowResendWaitPolicy } from '../../alm/outbound/narrow-resend/narrow-resend-setting.ts';
import { LatestRepository } from '../../cache/LatestRepository.ts';

/** A round trip older than this says nothing of the way there now, and its recipient may have left. */
const WAIT_TTL_MS = 10 * 60_000;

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
    readonly #waits = new LatestRepository<string, RecipientWait>({ ttlMs: WAIT_TTL_MS });

    constructor(policy: NarrowResendWaitPolicy) {
        this.#policy = policy;
    }

    /** The longest wait of these recipients, since one frame goes to all of them. */
    readWaitMs(recipientPeerIds: readonly string[], nowMs: number): number {
        const { initialMs, minMs } = this.#policy;
        const waitsMs = recipientPeerIds.map((peerId) => this.#waits.readAt(peerId, nowMs)?.waitMs ?? initialMs);
        return Math.max(minMs, ...waitsMs);
    }

    acceptRoundTrip(recipientPeerId: string, roundTripMs: number, nowMs: number): void {
        const known = this.#waits.readAt(recipientPeerId, nowMs)?.roundTrip;
        const roundTrip = known === undefined
            ? { smoothedMs: roundTripMs, variationMs: roundTripMs / 2 }
            : {
                smoothedMs: known.smoothedMs * 7 / 8 + roundTripMs / 8,
                variationMs: known.variationMs * 3 / 4 + Math.abs(known.smoothedMs - roundTripMs) / 4
            };
        const waitMs = this.#toBoundedMs(roundTrip.smoothedMs + 4 * roundTrip.variationMs);
        this.#waits.acceptAt({ key: recipientPeerId, value: { roundTrip, waitMs }, nowEpochMs: nowMs });
    }

    /** `waitedMs` ran out for these recipients. Several messages that waited alike double a wait once. */
    acceptMiss(recipientPeerIds: readonly string[], waitedMs: number, nowMs: number): void {
        for (const peerId of recipientPeerIds) {
            const known = this.#waits.readAt(peerId, nowMs);
            const waitMs = Math.max(known?.waitMs ?? this.#policy.initialMs, this.#toBoundedMs(2 * waitedMs));
            this.#waits.acceptAt({ key: peerId, value: { roundTrip: known?.roundTrip, waitMs }, nowEpochMs: nowMs });
        }
    }

    #toBoundedMs(waitMs: number): number {
        return Math.min(this.#policy.maxMs, Math.max(this.#policy.minMs, Math.ceil(waitMs)));
    }
}
