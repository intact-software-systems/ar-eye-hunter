import { toError } from '@shared/resilience/to-error.ts';

export namespace CappedFrameLoop {
    export interface Driver {
        /** Register future frame delivery; registration itself does not invoke the frame. */
        start(frame: () => void): void;
        stop(frame: () => void): void;
        resetTiming(): void;
    }

    export interface Dependencies {
        readonly driver: Driver;
        readonly nowMs: () => number;
        /** Receives the first error of a series of failed frames; the error that ends the loop is thrown instead. */
        readonly reportError: (error: Error) => void;
        readonly renderFrame: () => 'ready' | 'pending';
    }

    export interface Config {
        readonly frameIntervalMs: number;
    }
}

/** Well above the longest effect a game draws (about 1.7 s), so a fault that ends with one effect does not end the loop. */
const FAILING_LIMIT_MS = 5_000;
/** Time alone would end the loop at the second failure when the page was hidden between the first two. */
const FAILED_FRAMES_IN_A_ROW_MIN = 10;

/**
 * Draws one frame at a time. A failed frame is lost and the next one is drawn, because a driver such as Babylon's
 * stops delivering frames when an error reaches it. A loop that never drew, or keeps failing, stops and throws.
 */
export class CappedFrameLoop {
    private readonly dependencies: CappedFrameLoop.Dependencies;
    private readonly config: CappedFrameLoop.Config;
    private running = false;
    private disposed = false;
    private continuous = true;
    private dirty = true;
    private drawing = false;
    private drawn = false;
    private failedFramesInARow = 0;
    private failingSinceMs = 0;
    private invalidationVersion = 0;
    private lastFrameMs = 0;
    private readonly scheduledFrame = () => this.drawScheduledFrame();

    constructor(dependencies: CappedFrameLoop.Dependencies, config: CappedFrameLoop.Config) {
        this.dependencies = dependencies;
        this.config = config;
    }

    start(): void {
        if (this.disposed || this.running || this.drawing) {
            return;
        }
        this.drawFrame();
        this.startScheduling();
    }

    pauseWhenReady(): void {
        if (this.disposed || !this.continuous) {
            return;
        }
        this.continuous = false;
        this.invalidationVersion += 1;
        this.dirty = true;
        this.startScheduling();
    }

    invalidate(): void {
        if (this.disposed) {
            return;
        }
        this.dirty = true;
        this.invalidationVersion += 1;
        if (!this.running && !this.drawing) {
            this.dependencies.driver.resetTiming();
            this.drawFrame();
            this.startScheduling();
        }
    }

    resume(): void {
        if (this.disposed || this.continuous) {
            return;
        }
        this.continuous = true;
        this.dependencies.driver.resetTiming();
        if (!this.running && !this.drawing) {
            this.drawFrame();
            this.startScheduling();
        }
    }

    dispose(): void {
        this.disposed = true;
        this.stopScheduling();
    }

    private startScheduling(): void {
        if (this.running || this.disposed || (!this.continuous && !this.dirty)) {
            return;
        }
        this.running = true;
        this.dependencies.driver.start(this.scheduledFrame);
    }

    private stopScheduling(): void {
        if (this.running) {
            this.running = false;
            this.dependencies.driver.stop(this.scheduledFrame);
        }
    }

    private drawScheduledFrame(): void {
        if (!this.running || this.disposed) {
            return;
        }
        if (this.dependencies.nowMs() - this.lastFrameMs < this.config.frameIntervalMs) {
            return;
        }
        this.drawFrame();
    }

    private drawFrame(): void {
        this.lastFrameMs = this.dependencies.nowMs();
        const version = this.invalidationVersion;
        this.drawing = true;
        try {
            this.dirty = this.dependencies.renderFrame() === 'pending' || version !== this.invalidationVersion;
            this.drawn = true;
            this.failedFramesInARow = 0;
        }
        catch (error) {
            this.loseFrame(toError(error));
        }
        finally {
            this.drawing = false;
        }
        if (!this.continuous && !this.dirty) {
            this.stopScheduling();
        }
    }

    private loseFrame(error: Error): void {
        this.dirty = true;
        this.failedFramesInARow += 1;
        if (this.failedFramesInARow === 1) {
            this.failingSinceMs = this.lastFrameMs;
        }
        const limitReached = this.failedFramesInARow >= FAILED_FRAMES_IN_A_ROW_MIN &&
            this.lastFrameMs - this.failingSinceMs >= FAILING_LIMIT_MS;
        if (!this.drawn || limitReached) {
            this.dispose();
            throw error;
        }
        if (this.failedFramesInARow === 1) {
            this.dependencies.reportError(error);
        }
    }
}
