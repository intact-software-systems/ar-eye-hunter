import type { Either } from '../../../resilience/Either.ts';
import type { RateLimiter } from '../../../resilience/rate-limiter.ts';
import {
    computeWsQueueBoxServerFrameAdmission,
    toWsQueueBoxServerFrameBytes,
    type WsQueueBoxServerFrame,
    type WsQueueBoxServerFrameAdmission
} from './compute-ws-queue-box-server-frame-admission.ts';
import type { WsQueueBoxServerCapacityCounts } from './ws-queue-box-server-capacity-counts.ts';
import {
    createWsQueueBoxServerRateLimiter,
    type WsQueueBoxServerCapacityRate,
    type WsQueueBoxServerCapacityRefusal,
    type WsQueueBoxServerConnectionCapacityLimits
} from './ws-queue-box-server-capacity-limits.ts';

/** The gate's decision on one frame, and the release of what an admitted one holds in flight. */
export interface WsQueueBoxServerFrameHold {
    readonly decision: Either<WsQueueBoxServerCapacityRefusal, WsQueueBoxServerFrameAdmission>;
    /** Releases the frame's hold once, however often it runs; a refused frame holds nothing to release. */
    readonly settle: () => void;
    /** Whether the frame may be parsed: always for an admitted one, within the read allowance for a refused one. */
    readonly isReadable: boolean;
}

/**
 * How often one session's `none-kept` reports are written to one connection: three at once, and one more every five
 * seconds, so a few sessions leave room in that connection's rate for the reports of others.
 */
const NONE_KEPT_REPORTER_SHARE: WsQueueBoxServerCapacityRate = Object.freeze({ perSecond: 0.2, burst: 3 });

/**
 * One connection's gate state: its two frame buckets, the frames and bytes whose handling has not settled, the bytes of
 * refused frames the server still reads, the budget of the refusal NACKs the server writes to it, and the rates of the
 * `none-kept` reports it sends and is written.
 */
interface WsQueueBoxServerConnectionFrameState {
    readonly frameRate: RateLimiter;
    readonly frameBytes: RateLimiter;
    /** Holds as much as `frameBytes`: refused frames cost at most as much reading as admitted ones. */
    readonly refusedReads: RateLimiter;
    readonly refusalNacks: RateLimiter;
    readonly sentNoneKeptReports: RateLimiter;
    readonly heardNoneKeptReports: RateLimiter;
    /** By the session that reports: its share of `heardNoneKeptReports`, held until it is refilled. */
    readonly noneKeptReporterShares: Map<string, RateLimiter>;
    framesInFlight: number;
    bytesInFlight: number;
}

/**
 * The connection gate: one state per connection, in this server's memory. A frame it refuses spends nothing an admitted
 * frame would and holds nothing. It is counted under its limit, and its caller answers it, unless the connection has
 * spent its allowance for refused reads: then nobody parses the frame and its NACK is counted as withheld. A
 * connection's state leaves when it closes.
 */
export class WsQueueBoxServerConnectionCapacity {
    readonly #limits: WsQueueBoxServerConnectionCapacityLimits;
    /** A page sends one report a second whatever it loses, so a single stream's floor holds its reports. */
    readonly #noneKeptReportRate: WsQueueBoxServerCapacityRate;
    readonly #counts: WsQueueBoxServerCapacityCounts;
    readonly #statesByConnectionKey = new Map<string, WsQueueBoxServerConnectionFrameState>();

    constructor(counts: WsQueueBoxServerCapacityCounts) {
        this.#limits = counts.limits.connection;
        this.#noneKeptReportRate = counts.limits.sender.streamSendRate;
        this.#counts = counts;
    }

    /**
     * Judges a frame by its raw size as the socket delivered it. An admitted frame spends a frame token and its bytes
     * and is held in flight until its settlement runs, which its caller runs once its handling has resolved, or once
     * the sender gate refuses its message.
     */
    admitFrame(connectionKey: string, frame: WsQueueBoxServerFrame, nowEpochMs: number): WsQueueBoxServerFrameHold {
        const state = this.readState(connectionKey, nowEpochMs);
        const decision = computeWsQueueBoxServerFrameAdmission({
            limits: this.#limits,
            frame,
            reading: state,
            nowEpochMs
        });
        return decision.fold<WsQueueBoxServerFrameHold>(
            (refusal) => {
                this.#counts.recordRefusal(refusal);
                const isReadable = state.refusedReads.allowAt(nowEpochMs, toWsQueueBoxServerFrameBytes(frame));
                if (!isReadable) {
                    this.#counts.recordRefusalNack('withheld');
                }
                return { decision, settle: () => undefined, isReadable };
            },
            (admission) => ({
                decision,
                settle: this.holdFrame(state, admission.frameBytes, nowEpochMs),
                isReadable: true
            })
        );
    }

    /**
     * Whether the connection's refusal NACK budget holds a token now, read without spending. It judges no frame: an
     * outgoing NACK is not a frame the connection sent. A connection that has sent no frame yet starts its state here.
     */
    holdsRefusalNack(connectionKey: string, nowEpochMs: number): boolean {
        return this.readState(connectionKey, nowEpochMs).refusalNacks.isAllowedAt(nowEpochMs);
    }

    /** Spends one token for a refusal NACK written to a socket, in the turn that read the budget holding it. */
    spendRefusalNack(connectionKey: string, nowEpochMs: number): void {
        this.readState(connectionKey, nowEpochMs).refusalNacks.allowAt(nowEpochMs);
    }

    /** Spends one token of the rate of the reports the connection sends; false when it holds none. */
    admitSentNoneKeptReport(connectionKey: string, nowEpochMs: number): boolean {
        return this.readState(connectionKey, nowEpochMs).sentNoneKeptReports.allowAt(nowEpochMs);
    }

    /**
     * Spends one token of the rate of the reports written to the connection, at the figure of the refusal NACKs written
     * to it, and one of the reporter's share of it; false when either holds none, and then neither is spent.
     */
    admitHeardNoneKeptReport(connectionKey: string, reporterPeerId: string, nowEpochMs: number): boolean {
        const { heardNoneKeptReports, noneKeptReporterShares } = this.readState(connectionKey, nowEpochMs);
        const share = noneKeptReporterShares.get(reporterPeerId) ??
            createWsQueueBoxServerRateLimiter(NONE_KEPT_REPORTER_SHARE, nowEpochMs);
        if (!share.isAllowedAt(nowEpochMs) || !heardNoneKeptReports.allowAt(nowEpochMs)) {
            return false;
        }
        // A share is held only for a report that is written, so the connection's rate bounds how many are held.
        for (const [peerId, held] of noneKeptReporterShares) {
            if (held.computeTokensAt(nowEpochMs) === NONE_KEPT_REPORTER_SHARE.burst) {
                noneKeptReporterShares.delete(peerId);
            }
        }
        share.allowAt(nowEpochMs);
        noneKeptReporterShares.set(reporterPeerId, share);
        return true;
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

    private readState(connectionKey: string, nowEpochMs: number): WsQueueBoxServerConnectionFrameState {
        return this.#statesByConnectionKey.get(connectionKey) ?? this.createState(connectionKey, nowEpochMs);
    }

    private createState(connectionKey: string, nowEpochMs: number): WsQueueBoxServerConnectionFrameState {
        const state = {
            frameRate: createWsQueueBoxServerRateLimiter(this.#limits.frameRate, nowEpochMs),
            frameBytes: createWsQueueBoxServerRateLimiter(this.#limits.frameBytes, nowEpochMs),
            refusedReads: createWsQueueBoxServerRateLimiter(this.#limits.frameBytes, nowEpochMs),
            refusalNacks: createWsQueueBoxServerRateLimiter(this.#limits.refusalNackRate, nowEpochMs),
            sentNoneKeptReports: createWsQueueBoxServerRateLimiter(this.#noneKeptReportRate, nowEpochMs),
            heardNoneKeptReports: createWsQueueBoxServerRateLimiter(this.#limits.refusalNackRate, nowEpochMs),
            noneKeptReporterShares: new Map<string, RateLimiter>(),
            framesInFlight: 0,
            bytesInFlight: 0
        };
        this.#statesByConnectionKey.set(connectionKey, state);
        this.#counts.setHeldConnections(this.#statesByConnectionKey.size);
        return state;
    }
}
