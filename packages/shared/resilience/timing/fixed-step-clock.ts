export namespace FixedStepClock {
    export interface Config {
        readonly stepSeconds: number;
        /** The most one frame can add, so a stalled or hidden tab never replays its whole gap. */
        readonly maxFrameSeconds: number;
    }
}

/** Turns monotonic frame timestamps into whole fixed steps; the caller runs each step and owns any budget. */
export class FixedStepClock {
    private readonly config: FixedStepClock.Config;
    private originMs: number;
    private pendingSeconds = 0;

    constructor(config: FixedStepClock.Config, originMs: number) {
        this.config = config;
        this.originMs = originMs;
    }

    /** Adds the capped time since the previous frame and returns it in seconds. */
    advance(nowMs: number): number {
        const frameSeconds = Math.min((nowMs - this.originMs) / 1000, this.config.maxFrameSeconds);
        this.originMs = nowMs;
        this.pendingSeconds += frameSeconds;
        return frameSeconds;
    }

    /** Takes one step from the pending time; false when less than one step is pending. */
    consumeStep(): boolean {
        if (this.pendingSeconds < this.config.stepSeconds) {
            return false;
        }
        this.pendingSeconds -= this.config.stepSeconds;
        return true;
    }

    discardPending(): void {
        this.pendingSeconds = 0;
    }

    reset(originMs: number): void {
        this.originMs = originMs;
        this.pendingSeconds = 0;
    }
}
