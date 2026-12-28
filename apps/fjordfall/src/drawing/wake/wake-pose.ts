import {
    restPose,
    sampleAnimation,
    type AnimationClip,
    type PartPose
} from '../../parts/animation/animation.ts';
import { samplePartPose } from '../../parts/follow-turns.ts';
import type { ObjectPart } from '../../parts/part-selection.ts';
import { computeVolume, type Sketch } from '../extrusion.ts';

export function wakePartPose(part: ObjectPart | undefined, wakeTime?: number) {
    return wakeTime !== undefined && part?.ability === 'Automatic'
        ? samplePartPose({ part, elapsed: wakeTime })
        : restPose;
}

// The preview camera fits the authored clip. Leave room for lifts and turns even on a single block.
export function wakeTravel(sketch: Sketch) {
    const { maxRow, minRow } = computeVolume(sketch);
    return (maxRow - minRow + 1) * .12;
}

interface WakeMotion {
    readonly clip: AnimationClip;
    readonly still: boolean;
    readonly travel: number;
}

export function wakePose({ clip, still, travel }: WakeMotion, elapsed: number) {
    const wakeTime = still ? .37 : elapsed;
    const pose = sampleAnimation(clip, wakeTime);
    if (still || elapsed <= 0 || elapsed >= .65) {
        return { pose, wakeTime };
    }
    // A single lift with zero speed at both ends. Keep the chosen motion's clock running underneath.
    const phase = Math.PI * elapsed / .65;
    const lift = Math.sin(phase) ** 2;
    const [x, y, z] = pose.translation;
    const [pitch, yaw, roll] = pose.rotation;
    const rise = Math.min(2, travel);
    const lifted: PartPose = {
        translation: [x, y + rise * lift, z],
        rotation: [pitch, yaw, roll + 12 * lift * Math.cos(phase)],
        scale: pose.scale
    };
    return { pose: lifted, wakeTime };
}

// Keep the preview on the first displayed tick, even if the world took several ticks to load.
export class WakePoseBlend {
    private preview?: PartPose;
    private start?: { readonly tick: number; readonly pose: PartPose; };
    reset(preview?: PartPose) {
        this.start = undefined;
        this.preview = preview;
    }

    sample(live: PartPose, tick: number, reduced: boolean): PartPose {
        if (!this.preview) {
            return live;
        }
        const start = this.start ??= { tick, pose: live };
        const elapsed = tick - start.tick;
        if (reduced || elapsed < 0 || elapsed >= 18) {
            this.reset();
            return live;
        }
        if (!elapsed) {
            return this.preview;
        }
        const t = elapsed / 18;
        const weight = 1 - t * t * (3 - 2 * t);
        const { rotation, translation, scale } = this.preview;
        // Fade the initial angular difference. Recomputing the shortest path during Spin
        // can switch direction halfway through a turn.
        function angle(axis: number) {
            const delta = rotation[axis] - start.pose.rotation[axis];
            return live.rotation[axis] + weight * (delta - 360 * Math.round(delta / 360));
        }
        function shift(axis: number) {
            return live.translation[axis] + weight * (translation[axis] - live.translation[axis]);
        }
        return {
            rotation: [angle(0), angle(1), angle(2)],
            translation: [shift(0), shift(1), shift(2)],
            scale: live.scale + weight * (scale - live.scale)
        };
    }
}
