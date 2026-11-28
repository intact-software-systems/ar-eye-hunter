/**
 * The ordering tracks one sender used, each held for `holdMs` after its last message: the server's stores keep a
 * track's rows that long, whatever its messages' deadlines. The ledger releases a track with its last message
 * instead, so it cannot hold this count. Kept oldest use first, so the expired tracks are a prefix. A use stamped
 * on a clock that stepped back keeps the latest stamp, which keeps that order.
 */
export class WsQueueBoxServerSenderTracks {
    private readonly holdMs: number;
    private readonly lastUsedAtMsByTrackKey = new Map<string, number>();
    private latestUsedAtMs = Number.NEGATIVE_INFINITY;

    constructor(holdMs: number) {
        this.holdMs = holdMs;
    }

    isHeldAt(trackKey: string, nowMs: number): boolean {
        const lastUsedAtMs = this.lastUsedAtMsByTrackKey.get(trackKey);
        return lastUsedAtMs !== undefined && lastUsedAtMs + this.holdMs > nowMs;
    }

    getCountAt(nowMs: number): number {
        let expired = 0;
        for (const lastUsedAtMs of this.lastUsedAtMsByTrackKey.values()) {
            if (lastUsedAtMs + this.holdMs > nowMs) {
                break;
            }
            expired += 1;
        }
        return this.lastUsedAtMsByTrackKey.size - expired;
    }

    hold(trackKey: string, nowMs: number): void {
        this.latestUsedAtMs = Math.max(nowMs, this.latestUsedAtMs);
        this.lastUsedAtMsByTrackKey.delete(trackKey);
        this.lastUsedAtMsByTrackKey.set(trackKey, this.latestUsedAtMs);
        for (const [heldTrackKey, lastUsedAtMs] of this.lastUsedAtMsByTrackKey) {
            if (lastUsedAtMs + this.holdMs > this.latestUsedAtMs) {
                return;
            }
            this.lastUsedAtMsByTrackKey.delete(heldTrackKey);
        }
    }
}
