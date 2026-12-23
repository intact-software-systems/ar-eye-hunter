import { describe, expect, it } from 'vitest';

import { CappedFrameLoop } from '../../../../shared/resilience/timing/capped-frame-loop.ts';

class FrameDriver {
    nowMs = 0;
    scheduled: (() => void) | undefined;
    timingResets = 0;

    start(frame: () => void): void {
        this.scheduled = frame;
    }

    stop(frame: () => void): void {
        if (this.scheduled === frame) {
            this.scheduled = undefined;
        }
    }

    resetTiming(): void {
        this.timingResets += 1;
    }

    advance(nowMs: number): void {
        this.nowMs = nowMs;
        this.scheduled?.();
    }
}

/** These cases expect every frame to draw. */
function rethrow(error: unknown): never {
    throw error;
}

describe('capped frame lifecycle', () => {
    it('preserves an invalidation delivered during a ready render without recursive rendering', () => {
        const driver = new FrameDriver();
        const renderEvents = new Set<() => void>();
        let frames = 0;
        const loop = new CappedFrameLoop({
            driver,
            nowMs: () => driver.nowMs,
            reportError: rethrow,
            renderFrame: () => {
                frames += 1;
                for (const event of renderEvents) {
                    event();
                }
                return 'ready';
            }
        }, { frameIntervalMs: 40 });
        loop.start();
        loop.pauseWhenReady();
        driver.advance(40);
        const invalidate = () => loop.invalidate();
        renderEvents.add(invalidate);
        loop.invalidate();
        expect(frames).toBe(3);
        expect(driver.scheduled).toBeDefined();
        renderEvents.delete(invalidate);
        driver.advance(80);
        expect(frames).toBe(4);
        expect(driver.scheduled).toBeUndefined();
    });

    it('draws immediately, caps driver callbacks and stops only after a ready requested image', () => {
        const driver = new FrameDriver();
        const frames: number[] = [];
        let ready = false;
        const loop = new CappedFrameLoop({
            driver,
            nowMs: () => driver.nowMs,
            reportError: rethrow,
            renderFrame: () => {
                frames.push(driver.nowMs);
                return ready ? 'ready' : 'pending';
            }
        }, { frameIntervalMs: 40 });
        loop.start();
        loop.pauseWhenReady();
        driver.advance(10);
        driver.advance(40);
        expect(frames).toEqual([0, 40]);
        expect(driver.scheduled).toBeDefined();
        ready = true;
        driver.advance(80);
        driver.advance(120);
        expect(frames).toEqual([0, 40, 80]);
        expect(driver.scheduled).toBeUndefined();
        loop.pauseWhenReady();
        expect(frames).toEqual([0, 40, 80]);
    });

    it('redraws on invalidation without restarting continuous rendering, then resumes with fresh timing', () => {
        const driver = new FrameDriver();
        const frames: number[] = [];
        const loop = new CappedFrameLoop({
            driver,
            nowMs: () => driver.nowMs,
            reportError: rethrow,
            renderFrame: () => {
                frames.push(driver.nowMs);
                return 'ready';
            }
        }, { frameIntervalMs: 40 });
        loop.start();
        loop.pauseWhenReady();
        driver.advance(40);
        driver.advance(10000);
        loop.invalidate();
        expect(frames).toEqual([0, 40, 10000]);
        expect(driver.scheduled).toBeUndefined();
        loop.resume();
        expect(driver.timingResets).toBe(2);
        driver.advance(10010);
        driver.advance(10040);
        expect(frames).toEqual([0, 40, 10000, 10000, 10040]);
        expect(driver.scheduled).toBeDefined();
        loop.dispose();
    });

    it('cancels pending readiness on disposal and ignores queued callbacks and later requests', () => {
        const driver = new FrameDriver();
        let frames = 0;
        const loop = new CappedFrameLoop({
            driver,
            nowMs: () => driver.nowMs,
            reportError: rethrow,
            renderFrame: () => {
                frames += 1;
                return 'pending';
            }
        }, { frameIntervalMs: 40 });
        loop.start();
        const queued = driver.scheduled;
        loop.dispose();
        driver.nowMs = 100;
        queued?.();
        loop.invalidate();
        loop.resume();
        loop.start();
        expect(frames).toBe(1);
        expect(driver.scheduled).toBeUndefined();
    });

    it('loses only the failed frame, reports it once and draws the next', () => {
        const { driver, loop, renderer } = createFailingLoop();
        loop.start();
        renderer.failing = true;
        driver.advance(40);
        renderer.failing = false;
        driver.advance(80);
        driver.advance(120);
        expect(renderer.drawnAtMs).toEqual([0, 80, 120]);
        expect(renderer.reported).toEqual([renderer.failure]);
    });

    it('draws a requested image again after its frame failed', () => {
        const { driver, loop, renderer } = createFailingLoop();
        loop.start();
        loop.pauseWhenReady();
        driver.advance(40);
        expect(driver.scheduled).toBeUndefined();
        driver.nowMs = 80;
        renderer.failing = true;
        loop.invalidate();
        renderer.failing = false;
        driver.advance(120);
        expect(renderer.drawnAtMs).toEqual([0, 40, 120]);
        expect(driver.scheduled).toBeUndefined();
    });

    it('reports each series of failures once and counts a drawn frame as its end', () => {
        const { driver, loop, renderer } = createFailingLoop();
        loop.start();
        for (let series = 0; series < 2; series += 1) {
            renderer.failing = true;
            for (let frame = 0; frame < 59; frame += 1) {
                driver.advance(driver.nowMs + 40);
            }
            renderer.failing = false;
            driver.advance(driver.nowMs + 40);
        }
        expect(renderer.drawnAtMs).toEqual([0, 2_400, 4_800]);
        expect(renderer.reported).toEqual([renderer.failure, renderer.failure]);
        expect(driver.scheduled).toBeDefined();
    });

    it('releases scheduling and throws when 60 frames in a row have failed', () => {
        const { driver, loop, renderer } = createFailingLoop();
        loop.start();
        renderer.failing = true;
        for (let frame = 0; frame < 59; frame += 1) {
            driver.advance(driver.nowMs + 40);
        }
        expect(driver.scheduled).toBeDefined();
        expect(() => driver.advance(driver.nowMs + 40)).toThrow(renderer.failure);
        expect(driver.scheduled).toBeUndefined();
        renderer.failing = false;
        loop.invalidate();
        loop.resume();
        expect(renderer.drawnAtMs).toEqual([0]);
        expect(renderer.reported).toEqual([renderer.failure]);
    });

    it.each(['direct', 'scheduled'] as const)('stops at once if the first image fails on a %s start', (start) => {
        const { driver, loop, renderer } = createFailingLoop();
        renderer.failing = true;
        if (start === 'direct') {
            expect(() => loop.start()).toThrow(renderer.failure);
        }
        else {
            loop.pauseWhenReady();
            expect(() => driver.advance(40)).toThrow(renderer.failure);
        }
        expect(driver.scheduled).toBeUndefined();
        expect(renderer.reported).toEqual([]);
    });
});

function createFailingLoop() {
    const driver = new FrameDriver();
    const renderer = {
        failing: false,
        failure: new Error('graphics failure'),
        drawnAtMs: new Array<number>(),
        reported: new Array<unknown>()
    };
    const loop = new CappedFrameLoop({
        driver,
        nowMs: () => driver.nowMs,
        reportError: (error) => renderer.reported.push(error),
        renderFrame: () => {
            if (renderer.failing) {
                throw renderer.failure;
            }
            renderer.drawnAtMs.push(driver.nowMs);
            return 'ready';
        }
    }, { frameIntervalMs: 40 });
    return { driver, loop, renderer };
}
