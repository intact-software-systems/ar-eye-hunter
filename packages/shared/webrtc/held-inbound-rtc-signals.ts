import type { ALMessage } from '../al-contracts/al-contract.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '../al-contracts/al-message-resource-limits.ts';
import { resolveALMessageExpireAtMs } from '../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import {
    AL_VOLATILE_SESSION_INBOUND_COUNTED_LIFETIME_MS,
    AL_VOLATILE_SESSION_LIMITS
} from '../alm/volatile-budget/al-volatile-session-budget.ts';
import type { Timers } from '../resilience/timers.ts';
import { toError } from '../resilience/to-error.ts';
import { MAX_HELD_RTC_ICE_CANDIDATES } from './flush-rtc-ice-candidate-queue.ts';
import type { QRtcSignalingMessage } from './qrtc-signaling-contracts.ts';

/** Past this many held signals of all peers together a new one is dropped. */
export const MAX_HELD_INBOUND_RTC_SIGNALS = 256;

/** How long a held signal waits at most once its peer is admitted by a change that names no release. */
export const HELD_INBOUND_RTC_SIGNAL_RECHECK_MS = 1_000;

export namespace HeldInboundRtcSignals {
    /** A signal the inbound creation policy answered `retry` for. */
    export interface Signal {
        readonly envelope: ALMessage;
        readonly signal: QRtcSignalingMessage;
    }

    export interface Dependencies {
        /** The clock and timer that end a hold and look at the holds again. */
        readonly timers: Timers;
        /** The server's time a signal's deadline is judged by; undefined while none is known. */
        readonly readServerExpiryEpochMs: () => number | undefined;
        /** Whether a delivery would take the signal now; asking changes nothing. */
        readonly isAdmittedNow: (signal: QRtcSignalingMessage) => boolean;
        readonly receive: (held: Signal) => Promise<void>;
    }
}

interface HeldSignal extends HeldInboundRtcSignals.Signal {
    readonly bytes: number;
    readonly expireAtMs: number;
}

/**
 * The inbound signals of peers this page does not take yet, in the order they arrived. Nothing else keeps them: each
 * is handed on once its peer is admitted, or is gone at its own deadline.
 */
export class HeldInboundRtcSignals {
    private readonly held = new Set<HeldSignal>();
    private readonly dependencies: HeldInboundRtcSignals.Dependencies;
    private cancelRecheck: (() => void) | undefined;
    private closed = false;

    constructor(dependencies: HeldInboundRtcSignals.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Every answer but `held` means that the signal was dropped. */
    hold({ envelope, signal }: HeldInboundRtcSignals.Signal): 'held' | 'over-limit' | 'closed' {
        if (this.closed) {
            return 'closed';
        }
        this.deleteExpired();
        const bytes = computeALMessageEnvelopeBytes(envelope).right ?? AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
        if (!this.hasRoomFor(signal.fromId, bytes)) {
            return 'over-limit';
        }
        this.held.add({ envelope, signal, bytes, expireAtMs: this.toExpireAtMs(envelope) });
        this.startRecheck();
        return 'held';
    }

    /**
     * Hands on, oldest first, every held signal whose peer is admitted when its turn comes. One that is handed on can
     * change what admits the next, and can end here again.
     */
    releaseAdmitted(): void {
        this.deleteExpired();
        this.releaseEach([...this.held]);
    }

    /** `releaseAdmitted` for the signals of `peerId` alone; every other peer's stay held. */
    releaseAdmittedOf(peerId: string): void {
        this.deleteExpired();
        this.releaseEach([...this.held].filter((held) => held.signal.fromId === peerId));
    }

    /** Drops what is held, and holds nothing from now on. */
    close(): void {
        this.closed = true;
        this.held.clear();
        this.stopRecheckWhenEmpty();
    }

    private releaseEach(oldestFirst: readonly HeldSignal[]): void {
        for (const held of oldestFirst) {
            this.releaseIfAdmitted(held);
        }
        this.stopRecheckWhenEmpty();
    }

    private releaseIfAdmitted(held: HeldSignal): void {
        try {
            if (this.dependencies.isAdmittedNow(held.signal) && this.held.delete(held)) {
                void this.dependencies.receive(held).catch((caught) => logReleaseFailure(toError(caught)));
            }
        }
        catch (caught) {
            logReleaseFailure(toError(caught));
        }
    }

    private hasRoomFor(peerId: string, bytes: number): boolean {
        let heldBytes = bytes;
        let heldOfPeer = 0;
        for (const held of this.held) {
            heldBytes += held.bytes;
            heldOfPeer += held.signal.fromId === peerId ? 1 : 0;
        }
        return this.held.size < MAX_HELD_INBOUND_RTC_SIGNALS &&
            heldOfPeer < MAX_HELD_RTC_ICE_CANDIDATES &&
            heldBytes <= AL_VOLATILE_SESSION_LIMITS.maxBytes;
    }

    /** The signal's own deadline, and never past the longest time an arrival counts in a session's memory. */
    private toExpireAtMs(envelope: ALMessage): number {
        const deadlineAtMs = resolveALMessageExpireAtMs(envelope) ?? Infinity;
        const remainingMs = deadlineAtMs - (this.dependencies.readServerExpiryEpochMs() ?? -Infinity);
        return this.dependencies.timers.nowMs() +
            Math.min(remainingMs, AL_VOLATILE_SESSION_INBOUND_COUNTED_LIFETIME_MS);
    }

    private deleteExpired(): void {
        const nowMs = this.dependencies.timers.nowMs();
        for (const held of this.held) {
            if (held.expireAtMs <= nowMs) {
                this.held.delete(held);
            }
        }
    }

    // Not every admission is announced: a slot freed by a peer no room dials starts no reconcile pass.
    private startRecheck(): void {
        this.cancelRecheck ??= this.dependencies.timers.schedule(() => {
            this.cancelRecheck = undefined;
            this.releaseAdmitted();
            if (this.held.size > 0) {
                this.startRecheck();
            }
        }, HELD_INBOUND_RTC_SIGNAL_RECHECK_MS);
    }

    private stopRecheckWhenEmpty(): void {
        if (this.held.size === 0) {
            this.cancelRecheck?.();
            this.cancelRecheck = undefined;
        }
    }
}

function logReleaseFailure(failure: Error): void {
    console.error('A held inbound RTC signal failed', failure);
}
