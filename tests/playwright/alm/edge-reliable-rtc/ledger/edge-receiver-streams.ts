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
    readonly isResend: boolean;
}

/** What this page has of one sender's stream, as it states it to that sender. */
export interface EdgeConfirmation {
    readonly senderId: string;
    readonly stream: string;
    readonly ranges: readonly PositionRange[];
    /** As `EdgeRecipientStatement` has them; both only of a page that asks. */
    readonly asks?: boolean;
    readonly latest?: { readonly position: number; readonly heldMs: number; };
}

/** The same, as it states it to a neighbour's cache, which has not heard what lies below the ranges. */
export interface EdgeStreamStatement extends EdgeConfirmation {
    readonly lowestOpenPosition: number;
}

interface ReceivedStream extends EdgeStreamStatement {
    /** The page may have joined just before it, so what lies below it is not asked for. */
    readonly firstPosition: number;
    readonly lastPosition: number;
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
    /** Undefined for a page that does not ask the sender. */
    readonly asking: EdgeReceiverAskingPolicy | undefined;
}

export interface EdgeReceiverAskingPolicy {
    /** How long the confirmation of a first copy is held in place of `ackDelayMs`, which a repeat keeps. */
    readonly slowConfirmationMs: number;
    /** The longest random part of the wait for a gap, so the pages behind one lost link do not ask at one moment. */
    readonly gapRandomMs: number;
    readonly random: () => number;
}

/** The streams this page receives: which positions it has, and the confirmations it owes their senders. */
export class EdgeReceiverStreams {
    private readonly policy: EdgeReceiverPolicy;
    private readonly streams = new Map<string, ReceivedStream>();
    private readonly unconfirmed = new Set<string>();
    private confirmAtMs: number | undefined;
    /** The streams with a repeat, whose sender waits for the answer. */
    private readonly repeated = new Set<string>();
    private confirmRepeatsAtMs: number | undefined;

    constructor(policy: EdgeReceiverPolicy) {
        this.policy = policy;
    }

    /** A repeat is owed a confirmation too: its sender resent it because the last one did not arrive. */
    acceptFrame(stamp: EdgeFrameStamp, upstreamPeerId: string | undefined, nowMs: number): 'first' | 'duplicate' {
        const outcome = this.acceptServerCopy(stamp, nowMs, upstreamPeerId);
        this.unconfirmed.add(toStreamKey(stamp));
        const { ackDelayMs, asking } = this.policy;
        this.confirmAtMs ??= nowMs + (asking?.slowConfirmationMs ?? ackDelayMs);
        if (asking !== undefined && stamp.isResend) {
            this.repeated.add(toStreamKey(stamp));
            this.confirmRepeatsAtMs ??= nowMs + ackDelayMs;
        }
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
        const firstPosition = known?.firstPosition ?? stamp.position;
        const askFromPosition = this.policy.asking === undefined ? 1 : firstPosition;
        const hasNewGap = hasPositionGap(
            ranges,
            Math.max(lowestOpenPosition, askedThroughPosition + 1, askFromPosition)
        );
        this.streams.set(key, {
            senderId: stamp.senderId,
            stream: stamp.stream,
            ranges,
            lowestOpenPosition,
            firstPosition,
            lastPosition: stamp.position,
            lastHeardAtMs: nowMs,
            upstreamPeerId: upstreamPeerId ?? known?.upstreamPeerId,
            askedThroughPosition,
            gapDueAtMs: hasNewGap && this.policy.gapWaitMs !== undefined
                ? known?.gapDueAtMs ?? nowMs + this.policy.gapWaitMs + this.toRandomMs()
                : undefined
        });
        return seen ? 'duplicate' : 'first';
    }

    readEarliestDueAtMs(): number | undefined {
        const dueAtMs = [
            this.confirmAtMs,
            this.confirmRepeatsAtMs,
            ...[...this.streams.values()].map(({ gapDueAtMs }) => gapDueAtMs)
        ]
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

    /** Takes the neighbours to ask for gaps that outlasted the wait. */
    takeDueGapNeighbours(nowMs: number): ReadonlySet<string> {
        return new Set(this.takeDueGaps(nowMs).flatMap(({ upstreamPeerId }) => upstreamPeerId ?? []));
    }

    /** Takes what to state to the senders of streams whose gaps outlasted the wait: a confirmation that asks. */
    takeDueAsks(nowMs: number): readonly EdgeConfirmation[] {
        return this.takeDueGaps(nowMs).map((stream) => {
            this.unconfirmed.delete(toStreamKey(stream));
            return this.toConfirmation({ ...stream, gapDueAtMs: undefined }, nowMs);
        });
    }

    /** Each gap is taken once. */
    private takeDueGaps(nowMs: number): readonly ReceivedStream[] {
        const taken: ReceivedStream[] = [];
        for (const [key, stream] of this.streams) {
            if (stream.gapDueAtMs === undefined || stream.gapDueAtMs > nowMs) {
                continue;
            }
            const askedThroughPosition = stream.ranges.at(-1)?.[1] ?? stream.askedThroughPosition;
            this.streams.set(key, { ...stream, askedThroughPosition, gapDueAtMs: undefined });
            taken.push(stream);
        }
        return taken;
    }

    /** Takes one confirmation for each stream heard since the last ones, once their delay has passed. */
    takeDueConfirmations(nowMs: number): readonly EdgeConfirmation[] {
        const repeats = this.takeDueRepeats(nowMs);
        if (this.confirmAtMs === undefined || nowMs < this.confirmAtMs) {
            return repeats;
        }
        const confirmations = [
            ...repeats,
            ...[...this.unconfirmed].map((key) => this.toConfirmation(this.streams.get(key)!, nowMs))
        ];
        this.unconfirmed.clear();
        this.confirmAtMs = undefined;
        for (const [key, stream] of this.streams) {
            if (stream.lastHeardAtMs + this.policy.forgetAfterMs <= nowMs) {
                this.streams.delete(key);
            }
        }
        return confirmations;
    }

    private takeDueRepeats(nowMs: number): readonly EdgeConfirmation[] {
        if (this.confirmRepeatsAtMs === undefined || nowMs < this.confirmRepeatsAtMs) {
            return [];
        }
        const confirmations = [...this.repeated].filter((key) => this.unconfirmed.delete(key))
            .map((key) => this.toConfirmation(this.streams.get(key)!, nowMs));
        this.repeated.clear();
        this.confirmRepeatsAtMs = undefined;
        return confirmations;
    }

    private toConfirmation({ senderId, stream, ranges, ...held }: ReceivedStream, nowMs: number): EdgeConfirmation {
        return this.policy.asking === undefined
            ? { senderId, stream, ranges }
            : {
                senderId,
                stream,
                ranges,
                latest: { position: held.lastPosition, heldMs: nowMs - held.lastHeardAtMs },
                // Of a gap whose wait is over, again and again: the first ask may be lost.
                ...(held.gapDueAtMs === undefined &&
                        hasPositionGap(ranges, Math.max(held.lowestOpenPosition, held.firstPosition))
                    ? { asks: true }
                    : {})
            };
    }

    private toRandomMs(): number {
        const { asking } = this.policy;
        return asking === undefined ? 0 : Math.floor(asking.random() * asking.gapRandomMs);
    }
}

function toStreamKey({ senderId, stream }: Pick<EdgeFrameStamp, 'senderId' | 'stream'>): string {
    return `${senderId}/${stream}`;
}
