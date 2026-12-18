import { restPose, sampleAnimation, type AnimationClip, type PartPose } from '../parts/animation.ts';
import { samplePartPose } from '../parts/follow-turns.ts';
import type { ObjectPart } from '../parts/part-selection.ts';

export function wakePartPose(part: ObjectPart | undefined, wakeTime?: number) {
    return wakeTime !== undefined && part?.ability === 'Automatic' ? samplePartPose(part, wakeTime) : restPose;
}

export function wakePose(clip: AnimationClip, elapsed: number, still: boolean) {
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
    const lifted: PartPose = {
        translation: [x, y + 2 * lift, z],
        rotation: [pitch, yaw, roll + 12 * lift * Math.cos(phase)],
        scale: pose.scale
    };
    return { pose: lifted, wakeTime };
}
