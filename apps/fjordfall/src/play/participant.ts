import type { inputTriggers, ObjectRule } from '../rules/object-rule.ts';
import type { Footprint } from '../world/footprint.ts';
import {
    computePrompt,
    nearestInteraction
} from './nearest-interaction.ts';
import {
    blocksTransition,
    resolveExit,
    sweep,
    walkingFootprint,
    type PlayObject,
    type PlaySpace
} from './play-space.ts';
import type { PlayFrame, PlayInput, TickInput } from './solo-play.ts';
import { eyeHeight } from './visibility.ts';

export const step = 1 / 60;

export class Participant {
    readonly id: string;
    readonly near = new Set<ObjectRule>();
    readonly inventory = new Set<string>();
    team = '';
    driver: PlayObject | undefined;
    pedestrian: Footprint;
    aspect = 1;
    yaw = 0;
    pitch = -0.25;
    private speed = 0;
    private message = '';
    private messageUntil = 0;
    private pendingLookX = 0;
    private pendingLookY = 0;
    private interact = false;
    private honk = false;
    private lights = false;
    private contacts = new Set<PlayObject>();
    private previousContacts = new Set<PlayObject>();
    private interaction: PlayObject | undefined;
    private inputVehicle: PlayObject | undefined;

    constructor(id: string, spawn: Footprint) {
        this.id = id;
        this.pedestrian = spawn;
    }

    collect(input: PlayInput) {
        if (!this.interact) {
            this.aspect = input.aspect;
        }
        this.interact ||= input.interact;
        this.honk ||= input.honk;
        this.lights ||= input.lights;
        this.pendingLookX += input.lookX;
        this.pendingLookY += input.lookY;
    }

    move(source: PlayInput | TickInput, tail: number, space: PlaySpace) {
        let input: PlayInput;
        if ('sample' in source) {
            // Network samples precede the tick and have no local render interval to split.
            input = source.sample();
            this.collect(input);
            tail = 0;
        }
        else {
            input = source;
        }
        const remainingX = input.lookX * tail;
        const remainingY = input.lookY * tail;
        this.yaw -= this.pendingLookX - remainingX;
        this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - this.pendingLookY + remainingY));
        this.pendingLookX = remainingX;
        this.pendingLookY = remainingY;

        const driver = this.driver;
        const from = driver?.box ?? this.pedestrian;
        const to = driver ? this.drive(input, driver) : this.walk(input);
        const { box, contacts, stopped } = sweep({ from, to, driver, space });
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
        this.previousContacts = this.contacts;
        this.contacts = contacts;
    }

    interactWith(space: PlaySpace, tick: number) {
        this.inputVehicle = this.driver;
        this.interaction = undefined;
        if (!this.interact) {
            return;
        }
        if (!this.driver) {
            this.interaction = nearestInteraction(this.pedestrian, this, space);
            return;
        }
        const point = resolveExit(this.driver, space);
        if (!point) {
            this.hint('No space to exit. Drive to a clear spot.', tick);
            return;
        }
        this.pedestrian = point;
        this.driver = undefined;
        this.speed = 0;
    }

    events(source: PlayObject): Record<typeof inputTriggers[number], boolean> {
        return {
            'Touch begins': this.contacts.has(source) && !this.previousContacts.has(source),
            Interact: source === this.interaction,
            'Honk input': source === this.inputVehicle && this.honk,
            'Lights input': source === this.inputVehicle && this.lights
        };
    }

    clearEdges() {
        this.interact = false;
        this.lights = false;
        this.honk = false;
    }

    enter(target: PlayObject, space: PlaySpace, tick: number) {
        if (target.open) {
            this.hint('Close ' + target.item.name + ' before driving.', tick);
            return;
        }
        if (blocksTransition(target, space)) {
            this.hint('Ask others to move clear of ' + target.item.name + '.', tick);
            return;
        }
        this.driver = target;
        this.yaw = target.box.yaw + target.item.forward * Math.PI / 2;
        this.pitch = 0;
    }

    hint(message: string, tick: number) {
        this.message = message;
        this.messageUntil = tick + 120;
    }

    view(space: PlaySpace, tick: number): Omit<PlayFrame, 'poses' | 'players' | 'sounds'> {
        const { x, z } = this.driver?.box ?? this.pedestrian;
        const y = this.driver ? this.driver.bounds.height + 0.35 : eyeHeight;
        return {
            camera: { x, y, z, yaw: this.yaw, pitch: this.pitch },
            occupied: this.driver?.item.id,
            speed: this.speed,
            prompt: this.driver
                ? 'Exit ' + this.driver.item.name
                : computePrompt(nearestInteraction(this.pedestrian, this, space)),
            message: tick < this.messageUntil ? this.message : ''
        };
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
}
