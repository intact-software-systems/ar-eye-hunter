import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import {
    computeWsQueueBoxServerFrameAdmission,
    type WsQueueBoxServerFrame
} from './compute-ws-queue-box-server-frame-admission.ts';
import type { WsQueueBoxServerCapacityCounts } from './ws-queue-box-server-capacity-counts.ts';
import {
    createWsQueueBoxServerRateLimiter,
    type WsQueueBoxServerConnectionCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';

/** Releases what an admitted frame holds in flight; it releases nothing for a frame the gate counted as refused. */
export type WsQueueBoxServerFrameSettlement = () => void;

/** One connection's gate state: its two buckets, and the frames and bytes whose handling has not settled. */
interface WsQueueBoxServerConnectionFrameState {
    readonly frameRate: RateLimiter;
    readonly frameBytes: RateLimiter;
    framesInFlight: number;
    bytesInFlight: number;
}

/**
 * The connection gate, counting only: one state per connection, in this server's memory, kept as an enforcing gate
 * would keep it. A frame the decision would refuse spends and holds nothing and is counted under its limit; every
 * frame then proceeds as before. A connection's state leaves when it closes.
 */
export class WsQueueBoxServerConnectionCapacity {
    readonly #limits: WsQueueBoxServerConnectionCapacityLimits;
    readonly #counts: WsQueueBoxServerCapacityCounts;
    readonly #statesByConnectionKey = new Map<string, WsQueueBoxServerConnectionFrameState>();

    constructor(counts: WsQueueBoxServerCapacityCounts) {
        this.#limits = counts.limits.connection;
        this.#counts = counts;
    }

    /**
     * Judges a frame as the socket delivered it. An admitted frame spends a frame token and its bytes and is held in
     * flight until the returned settlement runs, which its caller runs once its handling has resolved.
     */
    admitFrame(
        connectionKey: string,
        frame: WsQueueBoxServerFrame,
        nowEpochMs: number
    ): WsQueueBoxServerFrameSettlement {
        const state = this.#statesByConnectionKey.get(connectionKey) ?? this.createState(connectionKey, nowEpochMs);
        return computeWsQueueBoxServerFrameAdmission({ limits: this.#limits, frame, reading: state, nowEpochMs }).fold(
            (refusal) => {
                this.#counts.recordRefusal(refusal);
                return () => undefined;
            },
            (admission) => this.holdFrame(state, admission.frameBytes, nowEpochMs)
        );
    }

    /** A frame that settles after its connection closed releases the dropped state, never a later connection's. */
    dropConnection(connectionKey: string): void {
        this.#statesByConnectionKey.delete(connectionKey);
        this.#counts.setHeldConnections(this.#statesByConnectionKey.size);
    }

    private holdFrame(
        state: WsQueueBoxServerConnectionFrameState,
        frameBytes: number,
        nowEpochMs: number
    ): WsQueueBoxServerFrameSettlement {
        // The decision read both buckets at this instant in this turn, with no `await` since, so both spends succeed.
        state.frameRate.allowAt(nowEpochMs);
        state.frameBytes.allowAt(nowEpochMs, frameBytes);
        state.framesInFlight += 1;
        state.bytesInFlight += frameBytes;
        this.#counts.recordFrameAdmission({
            framesInFlight: state.framesInFlight,
            bytesInFlight: state.bytesInFlight,
            frameRateDraw: this.#limits.frameRate.burst - state.frameRate.computeTokensAt(nowEpochMs),
            frameBytesDraw: this.#limits.frameBytes.burst - state.frameBytes.computeTokensAt(nowEpochMs)
        });
        return () => {
            state.framesInFlight -= 1;
            state.bytesInFlight -= frameBytes;
        };
    }

    private createState(connectionKey: string, nowEpochMs: number): WsQueueBoxServerConnectionFrameState {
        const state = {
            frameRate: createWsQueueBoxServerRateLimiter(this.#limits.frameRate, nowEpochMs),
            frameBytes: createWsQueueBoxServerRateLimiter(this.#limits.frameBytes, nowEpochMs),
            framesInFlight: 0,
            bytesInFlight: 0
        };
        this.#statesByConnectionKey.set(connectionKey, state);
        this.#counts.setHeldConnections(this.#statesByConnectionKey.size);
        return state;
    }
}
