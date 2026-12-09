import {
    describe,
    expect,
    it
} from 'vitest';

import { DropSimulation } from '../../../../apps/dropworks/src/board/drop-simulation.ts';
import { ChallengeWorld } from '../../../../apps/dropworks/src/challenges/challenge-world.ts';

interface ManualTime {
    nowMs: number;
}

class ManualFrames implements DropSimulation.FrameScheduler {
    readonly pending = new Map<number, (nowMs: number) => void>();
    private nextId = 1;

    request(frame: (nowMs: number) => void): number {
        const frameId = this.nextId;
        this.nextId += 1;
        this.pending.set(frameId, frame);
        return frameId;
    }

    cancel(frameId: number): void {
        this.pending.delete(frameId);
    }

    deliver(nowMs: number): void {
        const frames = [...this.pending.values()];
        this.pending.clear();
        for (const frame of frames) {
            frame(nowMs);
        }
    }
}

/** Counts its steps, spends `stepCostMs` of manual time on each, and reports `finished` after `finishAfterSteps`. */
class ScriptedWorld extends ChallengeWorld {
    steps = 0;
    stepCostMs = 0;
    private readonly time: ManualTime;
    private readonly finishAfterSteps: number;

    constructor(time: ManualTime, finishAfterSteps: number) {
        super([]);
        this.time = time;
        this.finishAfterSteps = finishAfterSteps;
    }

    step(): void {
        this.steps += 1;
        this.time.nowMs += this.stepCostMs;
        if (this.steps === this.finishAfterSteps) {
            this.result = 'finished';
        }
    }
}

type FrameReaction = 'none' | 'start-another-drop';

/** Plays the host: it records finished results and, when asked, starts a fresh drop from its first frame callback. */
class DropRig {
    readonly time: ManualTime = { nowMs: 0 };
    readonly frames = new ManualFrames();
    readonly finishes: string[] = [];
    readonly simulation: DropSimulation;
    replacement: ScriptedWorld | undefined = undefined;
    private readonly reaction: FrameReaction;

    constructor(reaction: FrameReaction) {
        this.reaction = reaction;
        this.simulation = new DropSimulation({
            frames: this.frames,
            nowMs: () => this.time.nowMs,
            onFrame: () => this.react(),
            onFinish: (result) => this.finishes.push(result)
        });
    }

    deliverFrame(nowMs: number): void {
        this.time.nowMs = nowMs;
        this.frames.deliver(nowMs);
    }

    private react(): void {
        if (this.reaction === 'start-another-drop' && this.replacement === undefined) {
            this.replacement = new ScriptedWorld(this.time, Number.POSITIVE_INFINITY);
            this.simulation.start(this.replacement);
        }
    }
}

describe('Dropworks drop simulation', () => {
    it('stops stepping at the result and reports it without requesting another frame', () => {
        const rig = new DropRig('none');
        const world = new ScriptedWorld(rig.time, 3);
        rig.simulation.start(world);

        // 80 ms holds nine 1/120 s steps; the world finishes on its third.
        rig.deliverFrame(80);

        expect(world.steps).toBe(3);
        expect(rig.finishes).toEqual(['finished']);
        expect(rig.frames.pending.size).toBe(0);
    });

    it('drops the remaining steps once one frame of physics outlasts a 60 Hz frame', () => {
        const rig = new DropRig('none');
        const world = new ScriptedWorld(rig.time, Number.POSITIVE_INFINITY);
        world.stepCostMs = 5;
        rig.simulation.start(world);

        // Nine steps are due, but the fourth step ends 20 ms into the frame.
        rig.deliverFrame(80);
        expect(world.steps).toBe(4);

        // 45 ms later only that frame's five steps run; the five left over were dropped.
        world.stepCostMs = 0;
        rig.deliverFrame(125);
        expect(world.steps).toBe(9);
    });

    it('a resumed drop steps from the resume time and does not catch up the paused interval', () => {
        const rig = new DropRig('none');
        const world = new ScriptedWorld(rig.time, Number.POSITIVE_INFINITY);
        rig.simulation.start(world);

        // 40 ms holds four whole 1/120 s steps.
        rig.deliverFrame(40);
        expect(world.steps).toBe(4);

        rig.simulation.pause();
        rig.time.nowMs = 1000;
        rig.simulation.resume();

        // The first frame 30 ms after resuming runs three steps, not a capped 80 ms of the pause.
        rig.deliverFrame(1030);
        expect(world.steps).toBe(7);
    });

    it('a frame callback that starts another drop ends the replaced drop without reporting it', () => {
        const rig = new DropRig('start-another-drop');
        const replaced = new ScriptedWorld(rig.time, 1);
        rig.simulation.start(replaced);

        rig.deliverFrame(80);

        expect(replaced.result).toBe('finished');
        expect(rig.finishes).toEqual([]);
        expect(rig.simulation.world).toBe(rig.replacement);
        expect(rig.frames.pending.size).toBe(1);
    });
});
