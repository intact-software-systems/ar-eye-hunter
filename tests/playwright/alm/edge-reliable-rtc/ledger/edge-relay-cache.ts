import type { EdgeFrameStamp, EdgeStreamStatement } from './edge-receiver-streams.ts';
import { isPositionInRanges } from './position-ranges.ts';

export interface EdgeCachedFrame<TPayload> {
    readonly stamp: EdgeFrameStamp;
    readonly payload: TPayload;
    /** The audience its sender signed: the cache lends the frame to no one else. */
    readonly audience: readonly string[];
    readonly expiresAtMs: number;
}

export interface EdgeRelayCachePolicy {
    readonly maxAgeMs: number;
    readonly maxBytes: number;
    readonly maxFramesPerAnswer: number;
}

interface HeldFrame<TPayload> {
    readonly frame: EdgeCachedFrame<TPayload>;
    readonly bytes: number;
    readonly forgetAtMs: number;
}

/** Recent room frames a page may lend a direct neighbour. It may forget any of them at any time: no delivery needs it. */
export class EdgeRelayCache<TPayload> {
    private readonly policy: EdgeRelayCachePolicy;
    /** Oldest first. */
    private readonly held = new Map<string, HeldFrame<TPayload>>();
    private bytes = 0;

    constructor(policy: EdgeRelayCachePolicy) {
        this.policy = policy;
    }

    /** Keeps the frame's first copy: a resend names only the recipients still missing. */
    keep(frame: EdgeCachedFrame<TPayload>, bytes: number, nowMs: number): void {
        this.forgetOld(nowMs);
        const key = `${frame.stamp.senderId}/${frame.stamp.stream}/${frame.stamp.position}`;
        if (this.held.has(key)) {
            return;
        }
        this.held.set(key, { frame, bytes, forgetAtMs: Math.min(nowMs + this.policy.maxAgeMs, frame.expiresAtMs) });
        this.bytes += bytes;
        for (const oldest of this.held.keys()) {
            if (this.bytes <= this.policy.maxBytes) {
                return;
            }
            this.forget(oldest);
        }
    }

    readBytes(): number {
        return this.bytes;
    }

    /** The held frames whose audience names `requester` and that its statements do not cover. */
    readFramesFor(
        requester: string,
        statements: readonly EdgeStreamStatement[],
        nowMs: number
    ): readonly EdgeCachedFrame<TPayload>[] {
        this.forgetOld(nowMs);
        const statementByStream = new Map(
            statements.map((statement) => [`${statement.senderId}/${statement.stream}`, statement])
        );
        return [...this.held.values()]
            .map(({ frame }) => frame)
            .filter(({ audience, stamp }) =>
                audience.includes(requester) &&
                !isCovered(statementByStream.get(`${stamp.senderId}/${stamp.stream}`), stamp.position)
            )
            .slice(0, this.policy.maxFramesPerAnswer);
    }

    private forgetOld(nowMs: number): void {
        for (const [key, { forgetAtMs }] of this.held) {
            if (forgetAtMs <= nowMs) {
                this.forget(key);
            }
        }
    }

    private forget(key: string): void {
        this.bytes -= this.held.get(key)?.bytes ?? 0;
        this.held.delete(key);
    }
}

function isCovered(statement: EdgeStreamStatement | undefined, position: number): boolean {
    return statement !== undefined &&
        (position < statement.lowestOpenPosition || isPositionInRanges(statement.ranges, position));
}
