import {
    hasPositionGap,
    isPositionInRanges,
    toRangesFrom,
    toRangesWith,
    type PositionRange
} from './position-ranges.ts';

export interface EdgeFrameStamp {
    readonly senderId: string;
    readonly stream: string;
    readonly position: number;
    readonly lowestOpenPosition: number;
}

/** What this page has of one sender's stream, as it states it to that sender. */
export interface EdgeConfirmation {
    readonly senderId: string;
    readonly stream: string;
    readonly ranges: readonly PositionRange[];
}

/** The same, as it states it to a neighbour's cache, which has not heard what lies below the ranges. */
export interface EdgeStreamStatement extends EdgeConfirmation {
    readonly lowestOpenPosition: number;
}

interface ReceivedStream extends EdgeStreamStatement {
    readonly lastHeardAtMs: number;
    /** The direct neighbour that passed the last frame on; undefined when the frame does not show it. */
    readonly upstreamPeerId: string | undefined;
    /** A neighbour was already asked for every position missing up to here. */
    readonly askedThroughPosition: number;
    readonly gapDueAtMs: number | undefined;
}

export interface EdgeReceiverPolicy {
    /** How long a confirmation waits for more arrivals, so one frame answers for all of them. */
    readonly ackDelayMs: number;
    /** A stream not heard for this long is forgotten; longer than any message of it can stay open. */
    readonly forgetAfterMs: number;
    /** How long a missing position may be mere reordering; undefined for a page that asks no cache. */
    readonly gapWaitMs: number | undefined;
}

/** The streams this page receives: which positions it has, and the confirmations it owes their senders. */
export class EdgeReceiverStreams {
    private readonly policy: EdgeReceiverPolicy;
    private readonly streams = new Map<string, ReceivedStream>();
    private readonly unconfirmed = new Set<string>();
    private confirmAtMs: number | undefined;

    constructor(policy: EdgeReceiverPolicy) {
        this.policy = policy;
    }

    /** A repeat is owed a confirmation too: its sender resent it because the last one did not arrive. */
    acceptFrame(stamp: EdgeFrameStamp, upstreamPeerId: string | undefined, nowMs: number): 'first' | 'duplicate' {
        const outcome = this.acceptServerCopy(stamp, nowMs, upstreamPeerId);
        this.unconfirmed.add(toStreamKey(stamp));
        this.confirmAtMs ??= nowMs + this.policy.ackDelayMs;
        return outcome;
    }

    /** A copy that the server brought, whose receipt the server itself returns to the sender. */
    acceptServerCopy(
        stamp: EdgeFrameStamp,
        nowMs: number,
        upstreamPeerId?: string
    ): 'first' | 'duplicate' {
        const key = toStreamKey(stamp);
        const known = this.streams.get(key);
        const lowestOpenPosition = Math.max(stamp.lowestOpenPosition, known?.lowestOpenPosition ?? 1);
        const seen = stamp.position < lowestOpenPosition || isPositionInRanges(known?.ranges ?? [], stamp.position);
        const ranges = toRangesFrom(toRangesWith(known?.ranges ?? [], stamp.position), lowestOpenPosition);
        const askedThroughPosition = known?.askedThroughPosition ?? 0;
        const hasNewGap = hasPositionGap(ranges, Math.max(lowestOpenPosition, askedThroughPosition + 1));
        this.streams.set(key, {
            senderId: stamp.senderId,
            stream: stamp.stream,
            ranges,
            lowestOpenPosition,
            lastHeardAtMs: nowMs,
            upstreamPeerId: upstreamPeerId ?? known?.upstreamPeerId,
            askedThroughPosition,
            gapDueAtMs: hasNewGap && this.policy.gapWaitMs !== undefined
                ? known?.gapDueAtMs ?? nowMs + this.policy.gapWaitMs
                : undefined
        });
        return seen ? 'duplicate' : 'first';
    }

    readEarliestDueAtMs(): number | undefined {
        const dueAtMs = [this.confirmAtMs, ...[...this.streams.values()].map(({ gapDueAtMs }) => gapDueAtMs)]
            .filter((atMs) => atMs !== undefined);
        return dueAtMs.length === 0 ? undefined : Math.min(...dueAtMs);
    }

    readStatements(): readonly EdgeStreamStatement[] {
        return [...this.streams.values()].map(({ senderId, stream, ranges, lowestOpenPosition }) => ({
            senderId,
            stream,
            ranges,
            lowestOpenPosition
        }));
    }

    /** Takes the neighbours to ask for gaps that outlasted the wait. Each gap is asked for once. */
    takeDueGapNeighbours(nowMs: number): ReadonlySet<string> {
        const neighbours = new Set<string>();
        for (const [key, stream] of this.streams) {
            if (stream.gapDueAtMs === undefined || stream.gapDueAtMs > nowMs) {
                continue;
            }
            const askedThroughPosition = stream.ranges.at(-1)?.[1] ?? stream.askedThroughPosition;
            this.streams.set(key, { ...stream, askedThroughPosition, gapDueAtMs: undefined });
            if (stream.upstreamPeerId !== undefined) {
                neighbours.add(stream.upstreamPeerId);
            }
        }
        return neighbours;
    }

    /** Takes one confirmation for each stream heard since the last ones, once their delay has passed. */
    takeDueConfirmations(nowMs: number): readonly EdgeConfirmation[] {
        if (this.confirmAtMs === undefined || nowMs < this.confirmAtMs) {
            return [];
        }
        const confirmations = [...this.unconfirmed].map((key) => {
            const { senderId, stream, ranges } = this.streams.get(key)!;
            return { senderId, stream, ranges };
        });
        this.unconfirmed.clear();
        this.confirmAtMs = undefined;
        for (const [key, stream] of this.streams) {
            if (stream.lastHeardAtMs + this.policy.forgetAfterMs <= nowMs) {
                this.streams.delete(key);
            }
        }
        return confirmations;
    }
}

function toStreamKey({ senderId, stream }: EdgeFrameStamp): string {
    return `${senderId}/${stream}`;
}
