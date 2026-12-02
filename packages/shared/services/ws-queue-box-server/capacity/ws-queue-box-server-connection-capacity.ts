import type { Either } from '../../../resilience/Either.ts';
import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import {
    computeWsQueueBoxServerFrameAdmission,
    type WsQueueBoxServerFrame,
    type WsQueueBoxServerFrameAdmission
} from './compute-ws-queue-box-server-frame-admission.ts';
import type { WsQueueBoxServerCapacityCounts } from './ws-queue-box-server-capacity-counts.ts';
import {
    createWsQueueBoxServerRateLimiter,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerConnectionCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';

/** The gate's decision on one frame, and the release of what an admitted one holds in flight. */
export interface WsQueueBoxServerFrameHold {
    readonly decision: Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerFrameAdmission>;
    /** Releases the frame's hold once, however often it runs; a refused frame holds nothing to release. */
    readonly settle: () => void;
}

/**
 * One connection's gate state: its two frame buckets, the frames and bytes whose handling has not settled, and the
 * budget of the refusal NACKs the server writes to it.
 */
interface WsQueueBoxServerConnectionFrameState {
    readonly frameRate: RateLimiter;
    readonly frameBytes: RateLimiter;
    readonly refusalNacks: RateLimiter;
    framesInFlight: number;
    bytesInFlight: number;
}

/**
 * The connection gate: one state per connection, in this server's memory. A frame it refuses spends and holds nothing
 * and is counted under its limit; its caller answers it. A connection's state leaves when it closes.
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
     * Judges a frame by its raw size as the socket delivered it. An admitted frame spends a frame token and its bytes
     * and is held in flight until its settlement runs, which its caller runs once its handling has resolved, or once
     * the sender gate refuses its message.
     */
    admitFrame(connectionKey: string, frame: WsQueueBoxServerFrame, nowEpochMs: number): WsQueueBoxServerFrameHold {
        const state = this.#statesByConnectionKey.get(connectionKey) ?? this.createState(connectionKey, nowEpochMs);
        const decision = computeWsQueueBoxServerFrameAdmission({
            limits: this.#limits,
            frame,
            reading: state,
            nowEpochMs
        });
        const settle = decision.fold(
            (refusal) => {
                this.#counts.recordRefusal(refusal);
                return () => undefined;
            },
            (admission) => this.holdFrame(state, admission.frameBytes, nowEpochMs)
        );
        return { decision, settle };
    }

    /**
     * Spends one of the connection's refusal NACK tokens, when it holds one. It judges no frame: an outgoing NACK is
     * not a frame the connection sent. A connection that has sent no frame yet starts its state here.
     */
    admitRefusalNack(connectionKey: string, nowEpochMs: number): boolean {
        const state = this.#statesByConnectionKey.get(connectionKey) ?? this.createState(connectionKey, nowEpochMs);
        return state.refusalNacks.allowAt(nowEpochMs);
    }

    /** A frame that settles after its connection closed releases the dropped state, never a later connection's. */
    dropConnection(connectionKey: string): void {
        this.#statesByConnectionKey.delete(connectionKey);
        this.#counts.setHeldConnections(this.#statesByConnectionKey.size);
    }

    /** Drops every connection's state, as the server stops holding its sockets. */
    dispose(): void {
        this.#statesByConnectionKey.clear();
        this.#counts.setHeldConnections(0);
    }

    private holdFrame(
        state: WsQueueBoxServerConnectionFrameState,
        frameBytes: number,
        nowEpochMs: number
    ): () => void {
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
        let settled = false;
        return () => {
            if (!settled) {
                settled = true;
                state.framesInFlight -= 1;
                state.bytesInFlight -= frameBytes;
            }
        };
    }

    private createState(connectionKey: string, nowEpochMs: number): WsQueueBoxServerConnectionFrameState {
        const state = {
            frameRate: createWsQueueBoxServerRateLimiter(this.#limits.frameRate, nowEpochMs),
            frameBytes: createWsQueueBoxServerRateLimiter(this.#limits.frameBytes, nowEpochMs),
            refusalNacks: createWsQueueBoxServerRateLimiter(this.#limits.refusalNackRate, nowEpochMs),
            framesInFlight: 0,
            bytesInFlight: 0
        };
        this.#statesByConnectionKey.set(connectionKey, state);
        this.#counts.setHeldConnections(this.#statesByConnectionKey.size);
        return state;
    }
}
