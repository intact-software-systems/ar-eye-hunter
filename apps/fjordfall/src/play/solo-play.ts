import { FixedStepClock } from '@shared/resilience/timing/fixed-step-clock.ts';

import { BLOCK_SIZE, GRID_SIZE } from '../drawing/extrusion.ts';
import {
    SELF,
    type ObjectRule,
    type RuleAction,
    type sounds
} from '../rules/object-rule.ts';
import { SPAWN } from '../world/cove.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import type { Footprint } from '../world/footprint.ts';
import {
    computePrompt,
    eyeHeight,
    nearestInteraction
} from './nearest-interaction.ts';
import {
    blocksClosing,
    PlayObject,
    resolveExit,
    sweep,
    walkingFootprint
} from './play-space.ts';

export interface PlayInput {
    readonly move: number;
    readonly turn: number;
    readonly strafe: number;
    readonly lookX: number;
    readonly lookY: number;
    readonly interact: boolean;
    readonly honk: boolean;
    readonly lights: boolean;
}

export interface PlayFrame {
    readonly camera: Camera;
    readonly poses: readonly Pose[];
    readonly occupied: string | undefined;
    readonly prompt: string;
    readonly speed: number;
    readonly sounds: readonly typeof sounds[number][];
    readonly message: string;
}

interface Camera extends GroundPoint {
    readonly y: number;
    readonly yaw: number;
    readonly pitch: number;
}
interface Pose extends GroundPoint {
    readonly id: string;
    readonly y: number;
    readonly yaw: number;
    readonly lit: boolean;
}

const step = 1 / 60;
const gateLift = GRID_SIZE * BLOCK_SIZE + 1;

export class SoloPlay {
    // One nanosecond of tolerance keeps exact frame splits from losing a step to rounding.
    private readonly clock = new FixedStepClock({ stepSeconds: step, maxFrameSeconds: 5 * step }, -0.000001);
    private elapsedMs = 0;
    private tick = 0;
    private readonly objects: PlayObject[];
    private readonly byId: Map<string, PlayObject>;
    private driver: PlayObject | undefined;
    private pedestrian = walkingFootprint(SPAWN);
    private contacts = new Set<PlayObject>();
    private speed = 0;
    private yaw = 0;
    private pitch = 0;
    private message = '';
    private messageUntil = 0;
    private cues: typeof sounds[number][] = [];
    private interact = false;
    private honk = false;
    private lights = false;

    constructor(world: FjordWorld) {
        this.objects = world.objects.map((item) => new PlayObject(item)).sort((a, b) => a.item.id < b.item.id ? -1 : 1);
        this.byId = new Map(this.objects.map((object) => [object.item.id, object]));
    }

    advance(elapsedSeconds: number, input: PlayInput): PlayFrame {
        this.elapsedMs += elapsedSeconds * 1000;
        this.clock.advance(this.elapsedMs);
        this.cues = [];
        this.interact ||= input.interact;
        this.honk ||= input.honk;
        this.lights ||= input.lights;
        this.yaw -= input.lookX;
        this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - input.lookY));

        while (this.clock.consumeStep()) {
            this.tick++;
            this.simulate(input);
            this.interact = false;
            this.honk = false;
            this.lights = false;
        }
        return this.frame();
    }

    private simulate(input: PlayInput) {
        const driver = this.driver;
        const from = driver?.box ?? this.pedestrian;
        const to = driver ? this.drive(input, driver) : this.walk(input);
        const { box, contacts, stopped } = sweep({ from, to, driver, objects: this.objects });
        if (driver) {
            driver.box = box;
            this.yaw += box.yaw - from.yaw;
            if (stopped) {
                this.speed = 0;
            }
        }
        else {
            this.pedestrian = box;
        }

        const interaction = this.interact && !driver ? nearestInteraction(box, this.yaw, this.objects) : undefined;
        if (driver && this.interact) {
            this.exit(driver);
        }
        for (const source of this.objects) {
            const events: Record<ObjectRule['trigger'], boolean> = {
                'Touch begins': contacts.has(source) && !this.contacts.has(source),
                Interact: source === interaction,
                'Honk input': source === driver && this.honk,
                'Lights input': source === driver && this.lights
            };
            for (const rule of source.item.rules) {
                if (!events[rule.trigger]) {
                    continue;
                }
                for (const action of rule.actions) {
                    this.apply(source, action);
                }
            }
        }
        this.contacts = contacts;
    }

    private walk(input: PlayInput): Footprint {
        this.yaw -= input.turn * 2.4 * step;
        const distance = 4 * step / Math.max(1, Math.hypot(input.move, input.strafe));
        return walkingFootprint({
            x: this.pedestrian.x + distance * (input.strafe * Math.cos(this.yaw) - input.move * Math.sin(this.yaw)),
            z: this.pedestrian.z - distance * (input.strafe * Math.sin(this.yaw) + input.move * Math.cos(this.yaw))
        });
    }

    private drive(input: PlayInput, driver: PlayObject): Footprint {
        const limit = driver.item.speed;
        const target = Math.max(-limit / 2, Math.min(limit, limit * input.move));
        const acceleration = input.move === 0 ? 6 : this.speed * input.move < 0 ? 18 : 9;
        this.speed += Math.sign(target - this.speed) * Math.min(Math.abs(target - this.speed), acceleration * step);
        const turn = Math.max(-1, Math.min(1, input.turn));
        const yaw = driver.box.yaw - 2 * step * turn * Math.sign(this.speed);
        const facing = yaw + driver.item.forward * Math.PI / 2;
        return {
            ...driver.box,
            yaw,
            x: driver.box.x - this.speed * step * Math.sin(facing),
            z: driver.box.z - this.speed * step * Math.cos(facing)
        };
    }

    private exit(driver: PlayObject) {
        const point = resolveExit(driver, this.objects);
        if (!point) {
            this.hint('No space to exit. Drive to a clear spot.');
            return;
        }
        this.pedestrian = point;
        this.driver = undefined;
        this.speed = 0;
    }

    private apply(source: PlayObject, action: RuleAction) {
        const target = action.target === SELF ? source : this.byId.get(action.target);
        if (!target) {
            return;
        }
        switch (action.kind) {
            case 'Drive':
                if (target.open) {
                    this.hint('Close ' + target.item.name + ' before driving.');
                    return;
                }
                this.driver = target;
                this.yaw = target.box.yaw + target.item.forward * Math.PI / 2;
                this.pitch = 0;
                break;
            case 'Toggle open':
                if (target === this.driver) {
                    return;
                }
                if (target.open && blocksClosing(target, this.objects, this.driver ? undefined : this.pedestrian)) {
                    this.hint('Move clear of ' + target.item.name + ' to close it.');
                    return;
                }
                target.open = !target.open;
                break;
            case 'Play sound':
                this.cues.push(action.sound);
                break;
            case 'Flash lights':
                if (this.tick - target.flashTick >= 60) {
                    target.flashTick = this.tick;
                }
        }
    }

    private hint(message: string) {
        this.message = message;
        this.messageUntil = this.tick + 120;
    }

    private frame(): PlayFrame {
        const { x, z } = this.driver?.box ?? this.pedestrian;
        const y = this.driver ? this.driver.height + 0.35 : eyeHeight;
        return {
            camera: { x, y, z, yaw: this.yaw, pitch: this.pitch },
            poses: this.objects.map(({ box, open, item, flashTick }) => ({
                id: item.id,
                x: box.x,
                z: box.z,
                yaw: box.yaw,
                y: open ? gateLift : 0,
                lit: this.tick - flashTick < 15
            })),
            occupied: this.driver?.item.id,
            speed: this.speed,
            prompt: this.driver
                ? 'Exit ' + this.driver.item.name
                : computePrompt(nearestInteraction(this.pedestrian, this.yaw, this.objects)),
            message: this.tick < this.messageUntil ? this.message : '',
            sounds: this.cues
        };
    }
}
