import { FIXED_STEP } from '../challenges/challenge-world.ts';

// One host (or the solo player) advances a fixed-step world on its local animation clock.
export class DropSimulation {
    world = null;
    frameId = null;
    accumulated = 0;
    previousTime = 0;

    constructor(onFrame, onFinish) {
        this.onFrame = onFrame;
        this.onFinish = onFinish;
    }

    start(world) {
        this.pause();
        this.world = world;
        this.resume();
    }

    resume() {
        if (!this.world || this.world.result || this.frameId !== null) {
            return;
        }
        this.previousTime = performance.now();
        this.accumulated = 0;
        this.frameId = requestAnimationFrame((now) => this.step(now));
    }

    pause() {
        if (this.frameId !== null) {
            cancelAnimationFrame(this.frameId);
        }
        this.frameId = null;
    }

    clear() {
        this.pause();
        this.world = null;
    }

    step(now) {
        this.frameId = null;
        const world = this.world;
        if (!world) {
            return;
        }
        this.accumulated += Math.min((now - this.previousTime) / 1000, 0.08);
        this.previousTime = now;
        while (this.accumulated >= FIXED_STEP && !world.result) {
            world.step();
            this.accumulated -= FIXED_STEP;
            // Yield to input and network delivery between expensive physics steps.
            if (performance.now() - now >= 1000 / 60) {
                this.accumulated = 0;
                break;
            }
        }
        this.onFrame(world, now);
        if (world !== this.world) {
            return;
        }
        if (world.result) {
            this.onFinish(world.result);
        }
        else {
            this.frameId = requestAnimationFrame((time) => this.step(time));
        }
    }
}
