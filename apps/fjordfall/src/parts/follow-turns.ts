import {
    restPose,
    sampleAnimation,
    type PartPose
} from './animation/animation.ts';
import type { ObjectPart } from './part-selection.ts';

export const turnLimit = 30;

class TurnSpring {
    degrees = 0;
    private velocity = 0;
    private readonly frequency: number;
    private readonly damping: number;
    constructor(frequency: number, damping: number) {
        this.frequency = frequency;
        this.damping = damping;
    }
    advance(target: number, seconds: number) {
        const force = this.frequency ** 2 * (target - this.degrees);
        this.velocity += (force - this.damping * this.velocity) * seconds;
        this.degrees += this.velocity * seconds;
        if (Math.abs(this.degrees) < .01 && Math.abs(this.velocity) < .1 && !target) {
            this.velocity = this.degrees = 0;
        }
    }
}

// Sample accepted headings once per physics step, including when steering is blocked.
export class TurnFollower {
    degrees = 0;
    private yaw: number;
    private readonly soft = new TurnSpring(13, 9);
    private readonly firm = new TurnSpring(24, 24);

    get springs() {
        return { Soft: this.soft.degrees, Firm: this.firm.degrees };
    }

    constructor(yaw: number) {
        this.yaw = yaw;
    }

    advance(yaw: number, seconds: number) {
        const delta = this.yaw - yaw;
        this.yaw = yaw;
        const rate = Math.atan2(Math.sin(delta), Math.cos(delta)) / seconds;
        const target = turnLimit * Math.max(-1, Math.min(1, rate / 2));
        // Reserve room for overshoot inside the joint's travel limit.
        this.soft.advance(.65 * target, seconds);
        this.firm.advance(.8 * target, seconds);
        this.degrees += (target - this.degrees) * .2;
        if (Math.abs(this.degrees) < .01) {
            this.degrees = 0;
        }
    }
}

export function turnPose(degrees: number): PartPose {
    return { ...restPose, rotation: [0, degrees, 0] };
}

interface SamplePartPoseInput {
    readonly part: ObjectPart | undefined;
    readonly elapsed?: number;
    readonly turnDegrees?: number;
    readonly springs?: TurnFollower['springs'];
}

export function samplePartPose({ part, elapsed, turnDegrees, springs }: SamplePartPoseInput) {
    if (!part) {
        return restPose;
    }
    if (part.ability === 'Follow turns') {
        const angle = part.stiffness ? springs?.[part.stiffness] : turnDegrees;
        return angle ? turnPose(Math.max(-turnLimit, Math.min(turnLimit, angle))) : restPose;
    }
    return part.clip && elapsed !== undefined ? sampleAnimation(part.clip, elapsed) : restPose;
}
