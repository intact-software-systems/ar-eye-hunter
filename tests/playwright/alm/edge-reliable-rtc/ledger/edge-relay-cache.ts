import type { EdgeFrameStamp, EdgeStreamStatement } from './edge-receiver-streams.ts';
import { hasPositionGap, isPositionInRanges } from './position-ranges.ts';

/**
 * Why a request found nothing to lend: the requester has all its neighbour knows of, the neighbour lacks the missing
 * frames too, or it has some whose sender did not name the requester, as for one that joined after they were sent.
 */
export type EdgeCacheMissReason = 'nothing-missing' | 'not-held' | 'held-for-others';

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

/**
 * What a page asks its neighbour for. `gaps` are the positions missing below the last one it has of each stream: what
 * lies above may still be under way on the link, which keeps its order. A link that just opened carried nothing before,
 * so its new neighbour is asked for `everything`.
 */
export interface EdgeCacheRequest {
    readonly statements: readonly EdgeStreamStatement[];
    readonly wants: 'gaps' | 'everything';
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
        { statements, wants }: EdgeCacheRequest,
        nowMs: number
    ): readonly EdgeCachedFrame<TPayload>[] {
        this.forgetOld(nowMs);
        const statementByStream = toStatementByStream(statements);
        return [...this.held.values()]
            .map(({ frame }) => frame)
            .filter(({ audience, stamp: { senderId, stream, position } }) => {
                const statement = statementByStream.get(`${senderId}/${stream}`);
                const lastPosition = statement?.ranges.at(-1)?.[1] ?? 0;
                return audience.includes(requester) && !isCovered(statement, position) &&
                    (wants === 'everything' || position < lastPosition);
            })
            .slice(0, this.policy.maxFramesPerAnswer);
    }

    /** For a request `readFramesFor` has just answered with nothing. */
    resolveMissReason(statements: readonly EdgeStreamStatement[]): EdgeCacheMissReason {
        const statementByStream = toStatementByStream(statements);
        const holdsUncovered = [...this.held.values()].some(({ frame: { stamp } }) =>
            !isCovered(statementByStream.get(`${stamp.senderId}/${stamp.stream}`), stamp.position)
        );
        if (holdsUncovered) {
            return 'held-for-others';
        }
        const lacksSome = statements.some(({ ranges, lowestOpenPosition }) =>
            hasPositionGap(ranges, lowestOpenPosition)
        );
        return lacksSome ? 'not-held' : 'nothing-missing';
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

function toStatementByStream(statements: readonly EdgeStreamStatement[]): ReadonlyMap<string, EdgeStreamStatement> {
    return new Map(statements.map((statement) => [`${statement.senderId}/${statement.stream}`, statement]));
}

function isCovered(statement: EdgeStreamStatement | undefined, position: number): boolean {
    return statement !== undefined &&
        (position < statement.lowestOpenPosition || isPositionInRanges(statement.ranges, position));
}
