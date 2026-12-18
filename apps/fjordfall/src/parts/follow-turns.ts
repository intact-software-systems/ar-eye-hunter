import { restPose, sampleAnimation, type PartPose } from './animation.ts';
import type { ObjectPart } from './part-selection.ts';

export const turnLimit = 30;

// Sample accepted headings once per physics step, including when steering is blocked.
export class TurnFollower {
    degrees = 0;
    private yaw: number;

    constructor(yaw: number) {
        this.yaw = yaw;
    }

    advance(yaw: number, seconds: number) {
        const delta = this.yaw - yaw;
        this.yaw = yaw;
        const rate = Math.atan2(Math.sin(delta), Math.cos(delta)) / seconds;
        const target = turnLimit * Math.max(-1, Math.min(1, rate / 2));
        this.degrees += (target - this.degrees) * .2;
        if (Math.abs(this.degrees) < .01) {
            this.degrees = 0;
        }
    }
}

export function turnPose(degrees: number): PartPose {
    return { ...restPose, rotation: [0, degrees, 0] };
}

export function samplePartPose(part: ObjectPart | undefined, elapsed?: number, turnDegrees?: number) {
    if (!part) {
        return restPose;
    }
    if (part.ability === 'Follow turns' && turnDegrees) {
        return turnPose(turnDegrees);
    }
    return part.clip && elapsed !== undefined ? sampleAnimation(part.clip, elapsed) : restPose;
}
