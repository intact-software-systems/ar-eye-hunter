import type { RallarRealtimeSendOptions } from '@shared-web/browser/rallar-realtime-facade.ts';

export namespace BrowserRealtimeWaitingSends {
    /** One send as the application asked for it; a later send has a higher order. */
    export interface Request {
        readonly order: number;
        /** What the send's `maxAgeMs` counts from. */
        readonly requestedAtMs: number;
    }

    export interface Target {
        readonly peerId: string;
        readonly laneId: string;
        readonly key: string;
    }

    export interface Entry {
        readonly waitingOrders: Set<number>;
        newestSentOrder: number;
    }
}

/** Knows, per peer, lane and key, which sends wait for their room or lane and whether a newer one takes their place. */
export class BrowserRealtimeWaitingSends {
    private readonly entries = new Map<string, BrowserRealtimeWaitingSends.Entry>();
    private lastOrder = 0;

    createRequest({ now }: Pick<RallarRealtimeSendOptions, 'now'>): BrowserRealtimeWaitingSends.Request {
        this.lastOrder += 1;
        return { order: this.lastOrder, requestedAtMs: (now ?? Date.now)() };
    }

    /** Counts the send as waiting for each target until `send` settles. */
    async waitDuring<T>(
        { order }: BrowserRealtimeWaitingSends.Request,
        targets: readonly BrowserRealtimeWaitingSends.Target[],
        send: () => Promise<T>
    ): Promise<T> {
        const entryKeys = targets.map(toEntryKey);
        for (const entryKey of entryKeys) {
            const entry = this.entries.get(entryKey) ?? { waitingOrders: new Set<number>(), newestSentOrder: 0 };
            entry.waitingOrders.add(order);
            this.entries.set(entryKey, entry);
        }
        try {
            return await send();
        }
        finally {
            for (const entryKey of entryKeys) {
                const waitingOrders = this.entries.get(entryKey)?.waitingOrders;
                waitingOrders?.delete(order);
                if (waitingOrders?.size === 0) {
                    this.entries.delete(entryKey);
                }
            }
        }
    }

    /** True once a newer send of the same key was sent, or still waits, to the same peer and lane. */
    isReplaced({ order }: BrowserRealtimeWaitingSends.Request, target: BrowserRealtimeWaitingSends.Target): boolean {
        const entry = this.readEntry(target);
        return entry !== undefined &&
            (entry.newestSentOrder > order || [...entry.waitingOrders].some((waiting) => waiting > order));
    }

    recordSent({ order }: BrowserRealtimeWaitingSends.Request, target: BrowserRealtimeWaitingSends.Target): void {
        const entry = this.readEntry(target);
        if (entry) {
            entry.newestSentOrder = Math.max(entry.newestSentOrder, order);
        }
    }

    private readEntry(target: BrowserRealtimeWaitingSends.Target): BrowserRealtimeWaitingSends.Entry | undefined {
        return this.entries.size === 0 ? undefined : this.entries.get(toEntryKey(target));
    }
}

function toEntryKey({ peerId, laneId, key }: BrowserRealtimeWaitingSends.Target): string {
    return JSON.stringify([peerId, laneId, key]);
}
