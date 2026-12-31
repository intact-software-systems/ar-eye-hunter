/** The time of the replay: ms from the measured page's opening. Until it starts, everything is due. */
export class ReplayClock {
    private startedAtMs = 0;

    /** `atMs` since 1970 is the page's opening. */
    start(atMs: number): void {
        this.startedAtMs = atMs;
    }

    nowMs(): number {
        return performance.timeOrigin + performance.now() - this.startedAtMs;
    }

    schedule(atMs: number, run: () => void): void {
        setTimeout(run, Math.max(0, atMs - this.nowMs()));
    }

    async waitUntil(atMs: number): Promise<void> {
        await new Promise<void>((resolve) => this.schedule(atMs, resolve));
    }
}
