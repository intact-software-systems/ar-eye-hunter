import type { QRtcDataChannel, RtcDataChannelOverflowMode } from './qrtc-data-channel.ts';

/** Why a send never reached the native channel. */
export interface RtcSendRejection {
    readonly status: 'cancelled' | 'expired' | 'closed';
    readonly reason: string;
}

export namespace RtcDataChannelSendQueue {
    export interface QueuedSend<TPayload> {
        readonly payload: TPayload;
        readonly key?: string;
        readonly maxAgeMs?: number;
        readonly expiresAtEpochMs?: number;
        readonly createdAtEpochMs: number;
    }

    export interface Policy {
        readonly overflow: RtcDataChannelOverflowMode;
        readonly maxQueueItems: number;
    }

    export interface OfferResult<TPayload> {
        readonly status: 'queued' | 'dropped' | 'replaced';
        readonly reason: string;
        readonly key?: string;
        readonly droppedOldest: boolean;
        readonly displaced: QueuedSend<TPayload> | undefined;
    }

    export interface RejectedSend<TPayload> {
        readonly queued: QueuedSend<TPayload>;
        readonly rejection: RtcSendRejection;
    }

    /** One reading of both clocks. The server's is undefined when it is not held, or when no queued send needs it. */
    export interface Times {
        readonly deviceEpochMs: number;
        readonly serverExpiryEpochMs: number | undefined;
    }
}

export class RtcDataChannelSendQueue<TPayload> {
    private readonly items: RtcDataChannelSendQueue.QueuedSend<TPayload>[] = [];
    private readonly indexByKey = new Map<string, number>();

    get size(): number {
        return this.items.length;
    }

    clear(): readonly RtcDataChannelSendQueue.QueuedSend<TPayload>[] {
        const removed = this.items.splice(0);
        this.indexByKey.clear();
        return removed;
    }

    offer(
        queued: RtcDataChannelSendQueue.QueuedSend<TPayload>,
        policy: RtcDataChannelSendQueue.Policy
    ): RtcDataChannelSendQueue.OfferResult<TPayload> {
        if (policy.overflow === 'drop-new') {
            return {
                status: 'dropped',
                reason: 'Back pressure',
                key: queued.key,
                droppedOldest: false,
                displaced: undefined
            };
        }
        if (policy.overflow === 'replace-by-key' && queued.key) {
            const index = this.indexByKey.get(queued.key);
            if (index !== undefined) {
                const displaced = this.items[index];
                this.items[index] = queued;
                return {
                    status: 'replaced',
                    reason: 'Replaced queued payload',
                    key: queued.key,
                    droppedOldest: false,
                    displaced
                };
            }
        }
        const droppedOldest = policy.overflow === 'drop-old' && this.items.length >= policy.maxQueueItems;
        const displaced = droppedOldest ? this.shift() : undefined;
        return this.enqueue(queued, policy, displaced);
    }

    shift(): RtcDataChannelSendQueue.QueuedSend<TPayload> | undefined {
        const shifted = this.items.shift();
        if (shifted) {
            this.rebuildIndexByKey();
        }
        return shifted;
    }

    remove(queued: RtcDataChannelSendQueue.QueuedSend<TPayload>): boolean {
        const index = this.items.indexOf(queued);
        if (index < 0) {
            return false;
        }
        this.items.splice(index, 1);
        this.rebuildIndexByKey();
        return true;
    }

    removeRejected(clocks: QRtcDataChannel.Clocks): readonly RtcDataChannelSendQueue.RejectedSend<TPayload>[] {
        if (this.items.length === 0) {
            return [];
        }
        const times = readQueueTimes(this.items, clocks);
        const removed: RtcDataChannelSendQueue.RejectedSend<TPayload>[] = [];
        const retained: RtcDataChannelSendQueue.QueuedSend<TPayload>[] = [];
        for (const queued of this.items) {
            const rejection = computeQueuedSendRejection(queued, times);
            if (rejection) {
                removed.push({ queued, rejection });
            }
            else {
                retained.push(queued);
            }
        }
        if (removed.length > 0) {
            this.items.splice(0, this.items.length, ...retained);
            this.rebuildIndexByKey();
        }
        return removed;
    }

    /** How long until the first queued send must be judged again; undefined when none has a limit. */
    readNextExpiryDelayMs(clocks: QRtcDataChannel.Clocks): number | undefined {
        if (this.items.length === 0) {
            return undefined;
        }
        const times = readQueueTimes(this.items, clocks);
        const earliest = Math.min(...this.items.map((queued) => computeExpiryDelayMs(queued, times)));
        return Number.isFinite(earliest) ? earliest : undefined;
    }

    private enqueue(
        queued: RtcDataChannelSendQueue.QueuedSend<TPayload>,
        policy: RtcDataChannelSendQueue.Policy,
        displaced: RtcDataChannelSendQueue.QueuedSend<TPayload> | undefined
    ): RtcDataChannelSendQueue.OfferResult<TPayload> {
        const droppedOldest = displaced !== undefined;
        if (this.items.length >= policy.maxQueueItems) {
            return { status: 'dropped', reason: 'Queue full', key: queued.key, droppedOldest, displaced };
        }
        this.items.push(queued);
        this.indexQueuedSend(queued, this.items.length - 1);
        return {
            status: 'queued',
            reason: policy.overflow === 'drop-old' ? 'Queued payload after dropping oldest' : 'Queued payload',
            key: queued.key,
            droppedOldest,
            displaced
        };
    }

    private indexQueuedSend(queued: RtcDataChannelSendQueue.QueuedSend<TPayload>, index: number): void {
        if (queued.key && !this.indexByKey.has(queued.key)) {
            this.indexByKey.set(queued.key, index);
        }
    }

    private rebuildIndexByKey(): void {
        this.indexByKey.clear();
        for (let index = 0; index < this.items.length; index++) {
            this.indexQueuedSend(this.items[index], index);
        }
    }
}

/** Without a server time the deadline cannot be judged, so the send is refused, and never called expired. */
export function computeRtcDeadlineRejection(
    expiresAtEpochMs: number,
    serverExpiryEpochMs: number | undefined
): RtcSendRejection | undefined {
    if (serverExpiryEpochMs === undefined) {
        return { status: 'closed', reason: 'Server time is unavailable to judge the send deadline' };
    }
    return expiresAtEpochMs <= serverExpiryEpochMs
        ? { status: 'expired', reason: 'Send deadline elapsed before native submission' }
        : undefined;
}

export function readRtcQueuedSendRejection<TPayload>(
    queued: RtcDataChannelSendQueue.QueuedSend<TPayload>,
    clocks: QRtcDataChannel.Clocks
): RtcSendRejection | undefined {
    return computeQueuedSendRejection(queued, readQueueTimes([queued], clocks));
}

function readQueueTimes<TPayload>(
    items: readonly RtcDataChannelSendQueue.QueuedSend<TPayload>[],
    clocks: QRtcDataChannel.Clocks
): RtcDataChannelSendQueue.Times {
    const isServerTimeNeeded = items.some((queued) => queued.expiresAtEpochMs !== undefined);
    return {
        deviceEpochMs: clocks.readDeviceEpochMs(),
        serverExpiryEpochMs: isServerTimeNeeded ? clocks.readServerExpiryEpochMs() : undefined
    };
}

function computeQueuedSendRejection<TPayload>(
    queued: RtcDataChannelSendQueue.QueuedSend<TPayload>,
    times: RtcDataChannelSendQueue.Times
): RtcSendRejection | undefined {
    const deadlineRejection = queued.expiresAtEpochMs === undefined
        ? undefined
        : computeRtcDeadlineRejection(queued.expiresAtEpochMs, times.serverExpiryEpochMs);
    if (deadlineRejection) {
        return deadlineRejection;
    }
    return queued.maxAgeMs !== undefined && times.deviceEpochMs - queued.createdAtEpochMs > queued.maxAgeMs
        ? { status: 'expired', reason: 'Queued payload expired' }
        : undefined;
}

/**
 * A deadline that no server time can judge is due at once: its send is refused when it is judged. A limit that is not a
 * finite number is never due, so it cannot hide the limits of the sends beside it.
 */
function computeExpiryDelayMs<TPayload>(
    queued: RtcDataChannelSendQueue.QueuedSend<TPayload>,
    times: RtcDataChannelSendQueue.Times
): number {
    const ageDelayMs = queued.maxAgeMs === undefined
        ? Infinity
        : queued.createdAtEpochMs + queued.maxAgeMs + 1 - times.deviceEpochMs;
    const deadlineDelayMs = queued.expiresAtEpochMs === undefined
        ? Infinity
        : queued.expiresAtEpochMs - (times.serverExpiryEpochMs ?? queued.expiresAtEpochMs);
    return Math.min(...[ageDelayMs, deadlineDelayMs].filter(Number.isFinite));
}
