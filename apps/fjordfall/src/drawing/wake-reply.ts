import type { PartPose } from '../parts/animation.ts';

export function replyPose(pose: PartPose, side: -1 | 1, seconds: number): PartPose {
    if (seconds >= .8) {
        return pose;
    }
    const progress = seconds < .2 ? seconds / .2 : (.8 - seconds) / .6;
    const lean = side * Math.sin(progress * Math.PI / 2);
    const [x, y, z] = pose.translation;
    const [pitch, yaw, roll] = pose.rotation;
    return {
        ...pose,
        translation: [x + lean, y, z],
        rotation: [pitch, yaw + 24 * lean, roll - 8 * lean]
    };
}
