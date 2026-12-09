import { FixedStepClock } from '@shared/resilience/timing/fixed-step-clock.ts';

import { FIXED_STEP } from '../challenges/challenge-world.ts';
import type { ChallengeWorld } from '../challenges/challenge-world.ts';

export namespace DropSimulation {
    /** Delivers one callback per display frame with that frame's timestamp, as `requestAnimationFrame` does. */
    export interface FrameScheduler {
        request(frame: (nowMs: number) => void): number;
        cancel(frameId: number): void;
    }

    export interface Dependencies {
        readonly frames: FrameScheduler;
        /** The monotonic clock the frame timestamps come from. */
        readonly nowMs: () => number;
        /** Runs after each frame's steps; it may pause, clear or restart the simulation. */
        readonly onFrame: (world: ChallengeWorld, nowMs: number) => void;
        readonly onFinish: (result: string) => void;
    }
}

const MAX_FRAME_SECONDS = 0.08;
const STEP_BUDGET_MS = 1000 / 60;

// One host (or the solo player) advances a fixed-step world on its local animation clock.
export class DropSimulation {
    private readonly dependencies: DropSimulation.Dependencies;
    private readonly clock: FixedStepClock;
    private current: ChallengeWorld | undefined = undefined;
    private frameId: number | undefined = undefined;

    constructor(dependencies: DropSimulation.Dependencies) {
        this.dependencies = dependencies;
        this.clock = new FixedStepClock(
            { stepSeconds: FIXED_STEP, maxFrameSeconds: MAX_FRAME_SECONDS },
            dependencies.nowMs()
        );
    }

    /** The world being dropped, kept after it finishes until the player edits or a new drop starts. */
    get world(): ChallengeWorld | undefined {
        return this.current;
    }

    start(world: ChallengeWorld): void {
        this.pause();
        this.current = world;
        this.resume();
    }

    resume(): void {
        if (this.current === undefined || this.current.result || this.frameId !== undefined) {
            return;
        }
        this.clock.reset(this.dependencies.nowMs());
        this.frameId = this.dependencies.frames.request((nowMs) => this.step(nowMs));
    }

    pause(): void {
        if (this.frameId !== undefined) {
            this.dependencies.frames.cancel(this.frameId);
        }
        this.frameId = undefined;
    }

    clear(): void {
        this.pause();
        this.current = undefined;
    }

    private step(nowMs: number): void {
        this.frameId = undefined;
        const world = this.current;
        if (world === undefined) {
            return;
        }
        this.clock.advance(nowMs);
        this.stepWorld(world, nowMs);
        this.dependencies.onFrame(world, nowMs);
        if (world !== this.current) {
            return;
        }
        if (world.result) {
            this.dependencies.onFinish(world.result);
        }
        else {
            this.frameId = this.dependencies.frames.request((time) => this.step(time));
        }
    }

    private stepWorld(world: ChallengeWorld, frameStartMs: number): void {
        while (!world.result && this.clock.consumeStep()) {
            world.step();
            // Yield to input and network delivery between expensive physics steps.
            if (this.dependencies.nowMs() - frameStartMs >= STEP_BUDGET_MS) {
                this.clock.discardPending();
                return;
            }
        }
    }
}
