import type { EdgeTrialParticipant } from './run-edge-trial.ts';

/** One frame between two pages, once however often the carrier repeated it. */
export interface EdgeTrialFrameHop {
    readonly frameId: string;
    readonly keys: readonly string[];
    readonly from: string;
    readonly to: string;
    readonly sentAtMs: number;
    /** Undefined when it never came out of the receiving page's data channel. */
    readonly arrivedAtMs: number | undefined;
}

export interface EdgeTrialFrameWays {
    readonly hops: readonly EdgeTrialFrameHop[];
    /** Every hop of the first frame in which the sender sent the message, over all pages; empty when it sent none. */
    getFirstFrameHops(senderId: string, key: string): readonly EdgeTrialFrameHop[];
    /** The hops from sender to recipient of the first copy that went between them nearest in time to `atMs`. */
    resolveHopCount(senderId: string, recipientId: string, atMs: number): number | undefined;
}

interface DeliveredWay {
    readonly sentAtMs: number;
    readonly hopCount: number;
}

/** Joins what each page noted of the frames it sent and got into each frame's way through the room. */
export function computeEdgeTrialFrameWays(participants: readonly EdgeTrialParticipant[]): EdgeTrialFrameWays {
    const hops = toFrameHops(participants);
    const hopsByFrame = Map.groupBy(hops, ({ frameId }) => frameId);
    const firstFrameByMessage = new Map<string, EdgeTrialFrameHop>();
    for (const hop of hops) {
        for (const key of hop.keys) {
            const message = `${hop.from}/${key}`;
            const first = firstFrameByMessage.get(message);
            firstFrameByMessage.set(message, first === undefined || hop.sentAtMs < first.sentAtMs ? hop : first);
        }
    }
    const deliveredByPair = new Map<string, DeliveredWay[]>();
    for (const { sessionId, sends } of participants) {
        for (const { key } of sends) {
            const first = firstFrameByMessage.get(`${sessionId}/${key}`);
            const hopCounts = first === undefined
                ? new Map<string, number>()
                : computeHopCounts(sessionId, hopsByFrame.get(first.frameId)!);
            for (const [recipientId, hopCount] of hopCounts) {
                const pair = `${sessionId}/${recipientId}`;
                deliveredByPair.set(pair, [
                    ...deliveredByPair.get(pair) ?? [],
                    { sentAtMs: first!.sentAtMs, hopCount }
                ]);
            }
        }
    }
    return {
        hops,
        getFirstFrameHops: (senderId, key) => {
            const first = firstFrameByMessage.get(`${senderId}/${key}`);
            return first === undefined
                ? []
                : hopsByFrame.get(first.frameId)!.toSorted((left, right) => left.sentAtMs - right.sentAtMs);
        },
        resolveHopCount: (senderId, recipientId, atMs) => {
            const toDistance = ({ sentAtMs }: DeliveredWay) => Math.abs(sentAtMs - atMs);
            return deliveredByPair.get(`${senderId}/${recipientId}`)
                ?.reduce((nearest, way) => toDistance(way) < toDistance(nearest) ? way : nearest).hopCount;
        }
    };
}

function toFrameHops(participants: readonly EdgeTrialParticipant[]): readonly EdgeTrialFrameHop[] {
    const arrivedAtMs = new Map<string, number>();
    for (const { sessionId, framesArrived } of participants) {
        for (const { frameId, atMs } of framesArrived) {
            const arrival = `${sessionId}/${frameId}`;
            arrivedAtMs.set(arrival, arrivedAtMs.get(arrival) ?? atMs);
        }
    }
    const hopByName = new Map<string, EdgeTrialFrameHop>();
    for (const { sessionId: from, framesSent } of participants) {
        for (const { frameId, keys, toSessionId: to, atMs: sentAtMs } of framesSent) {
            const name = `${from}/${to}/${frameId}`;
            if (!hopByName.has(name)) {
                const hop = { frameId, keys, from, to, sentAtMs, arrivedAtMs: arrivedAtMs.get(`${to}/${frameId}`) };
                hopByName.set(name, hop);
            }
        }
    }
    return [...hopByName.values()];
}

/** The hops from `origin` to each page the frame came out at. */
function computeHopCounts(origin: string, hops: readonly EdgeTrialFrameHop[]): ReadonlyMap<string, number> {
    const reached = new Map([[origin, 0]]);
    for (const page of reached.keys()) {
        for (const { from, to, arrivedAtMs } of hops) {
            if (from === page && arrivedAtMs !== undefined && !reached.has(to)) {
                reached.set(to, reached.get(page)! + 1);
            }
        }
    }
    reached.delete(origin);
    return reached;
}
