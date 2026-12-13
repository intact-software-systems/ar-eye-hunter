import type { GroundPoint } from '../world/fjord-world.ts';
import type { PlayObject, PlaySpace } from './play-space.ts';
import type { PlayFrame } from './solo-play.ts';
import { canSwim } from './swim.ts';

export interface SoloFrame extends PlayFrame {
    readonly food?: GroundPoint & { readonly y: number; };
}

export class FishMeal {
    static start(body: PlayObject | undefined, space: PlaySpace, tick: number) {
        if (!body || body.broken || body.breach || !canSwim(body, space, body)) {
            return;
        }
        return new FishMeal(body, tick);
    }
    private readonly body: PlayObject;
    private readonly start: number;
    private constructor(body: PlayObject, tick: number) {
        this.body = body;
        this.start = tick;
    }
    active(tick: number) {
        return !this.body.broken && tick - this.start < 150;
    }
    diner(tick: number) {
        if (this.active(tick)) {
            return this.body.item.id;
        }
    }
    show(frame: PlayFrame): SoloFrame {
        if (!this.active(frame.tick)) {
            return frame;
        }
        const age = frame.tick - this.start;
        if (age >= 75) {
            return { ...frame, message: 'Fed! Resting for a moment.' };
        }
        const { x, z, yaw, width } = this.body.box;
        const reach = width * .45;
        const mouth = this.body.altitude + this.body.bounds.height * .5;
        const food = { x: x - reach * Math.cos(yaw), z: z + reach * Math.sin(yaw), y: .35 + (mouth - .35) * age / 75 };
        return { ...frame, food, message: 'Swimming up for food…' };
    }
}
