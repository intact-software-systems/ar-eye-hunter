/** One audience's sends in the order of their positions, which the recipients confirm. */
export interface EdgeSendStream {
    readonly id: string;
    nextPosition: number;
    /** Ascending, as positions are given out in order. */
    readonly openMsgIds: Map<number, string>;
}

export namespace EdgeSendStreams {
    export interface Dependencies {
        readonly maxStreams: number;
        readonly newStreamId: () => string;
    }
}

/** The streams of one page's sends by their audience's key, as many as its bound and those with an open message. */
export class EdgeSendStreams {
    private readonly dependencies: EdgeSendStreams.Dependencies;
    private readonly streamsByKey = new Map<string, EdgeSendStream>();

    constructor(dependencies: EdgeSendStreams.Dependencies) {
        this.dependencies = dependencies;
    }

    /** In the order of their positions; none for a stream that this page does not hold. */
    getOpenMsgIds(streamId: string): readonly string[] {
        const stream = [...this.streamsByKey.values()].find(({ id }) => id === streamId);
        return [...stream?.openMsgIds.values() ?? []];
    }

    getLowestOpenPosition({ openMsgIds, nextPosition }: EdgeSendStream): number {
        return openMsgIds.keys().next().value ?? nextPosition;
    }

    /** Gives the message the next position of the stream that `key` names, which starts with the first message. */
    takePosition(key: string, msgId: string): { readonly stream: EdgeSendStream; readonly position: number; } {
        const stream = this.openStream(key);
        const position = stream.nextPosition;
        stream.nextPosition += 1;
        stream.openMsgIds.set(position, msgId);
        return { stream, position };
    }

    /** Takes back a position that nobody has, so the next message gets it, unless a later position is out already. */
    takeBackPosition(stream: EdgeSendStream, position: number): void {
        if (stream.nextPosition === position + 1) {
            stream.nextPosition = position;
        }
    }

    private openStream(key: string): EdgeSendStream {
        const known = this.streamsByKey.get(key);
        const stream = known ?? { id: this.dependencies.newStreamId(), nextPosition: 1, openMsgIds: new Map() };
        this.streamsByKey.delete(key);
        this.streamsByKey.set(key, stream);
        if (this.streamsByKey.size > this.dependencies.maxStreams) {
            const idle = [...this.streamsByKey].find(([, { openMsgIds }]) => openMsgIds.size === 0);
            if (idle !== undefined && idle[0] !== key) {
                this.streamsByKey.delete(idle[0]);
            }
        }
        return stream;
    }
}
