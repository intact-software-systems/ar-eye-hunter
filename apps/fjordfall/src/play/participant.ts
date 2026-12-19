import { type TravelForm } from '../abilities/travel-design.ts';
import type { inputTriggers, ObjectRule } from '../rules/object-rule.ts';
import { computeWalkingSpeed } from '../terrain/travel-surface.ts';
import { supportAt } from '../terrain/voxel-world.ts';
import type { Footprint } from '../world/geometry/footprint.ts';
import { nearestInteraction } from './nearest-interaction.ts';
import { attachCart } from './physics/cart.ts';
import { walkingFootprint } from './physics/collision.ts';
import { blocked, blocksTransition, type PlaySpace } from './physics/play-space.ts';
import { sweep } from './physics/sweep.ts';
import type { WalkingPosition } from './physics/walking-position.ts';
import type { PlayObject } from './play-object.ts';
import type {
    PlayFrame,
    PlayInput,
    TickInput
} from './solo-play.ts';
import { gardenPath } from './travel/garden-path.ts';
import { arrivalSubject, participantCamera } from './travel/participant-camera.ts';
import { updateFloor } from './travel/update-floor.ts';
import { prompt, vehicleInteraction } from './travel/vehicle-interaction.ts';
import { VehicleMotion } from './travel/vehicle-motion.ts';
import { eyeHeight } from './visibility.ts';

export const step = 1 / 60;
export const defaultWalkingPitch = -0.25;

export namespace Participant {
    export interface Motion {
        readonly soloFreePlay?: boolean;
        readonly source: PlayInput | TickInput;
        readonly tail: number;
        readonly space: PlaySpace;
        readonly tick: number;
    }
}

export class Participant {
    readonly id: string;
    readonly near = new Set<ObjectRule>();
    readonly inventory = new Set<string>();
    spectating = false;
    explore(source: PlayInput | TickInput) {
        const input = 'sample' in source ? source.sample() : source;
        this.yaw -= input.lookX;
        this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - input.lookY));
        this.pedestrian = this.walk(input, undefined);
        this.clearEdges();
    }
    team = '';
    assignedTeam = '';
    private carrying?: {
        target: PlayObject;
        origin: Pick<PlayObject, 'box' | 'floor' | 'altitude' | 'placementHeight'>;
    };
    get held() {
        return this.carrying?.target;
    }
    get carryOrigin() {
        return this.carrying?.origin;
    }
    pickUp(target: PlayObject) {
        const { box, floor, altitude, placementHeight } = target;
        this.carrying = { target, origin: { box, floor, altitude, placementHeight } };
        target.heldBy = this.id;
        target.placementHeight = 0;
    }
    cancelCarry() {
        if (this.carrying) {
            const { target, origin } = this.carrying;
            Object.assign(target, origin);
            target.heldBy = '';
            this.carrying = undefined;
        }
    }
    floor = 0;
    altitude = 0;
    impulse = 0;
    gravity = 9.81;
    teleportUntil = 0;
    arrivalSubject?: PlayObject;
    thirdPerson = false;
    mounted = false;
    driver: PlayObject | undefined;
    pedestrian: Footprint;
    aspect = 1;
    yaw = 0;
    pitch = defaultWalkingPitch;
    readonly vehicle = new VehicleMotion();
    private message = '';
    private messageUntil = 0;
    private pendingLookX = 0;
    private pendingLookY = 0;
    private interact = false;
    private honk = false;
    private lights = false;
    private contacts = new Set<PlayObject>();
    private previousContacts = new Set<PlayObject>();
    promptTarget?: PlayObject;
    private interaction: PlayObject | undefined;
    private inputVehicle: PlayObject | undefined;

    constructor(id: string, spawn: WalkingPosition) {
        this.id = id;
        this.pedestrian = spawn.point;
        this.floor = spawn.floor;
    }

    collect(input: PlayInput) {
        if (!this.interact) {
            this.aspect = input.aspect;
        }
        if (input.camera) {
            this.arrivalSubject = undefined;
            if (this.driver?.mount && this.thirdPerson) {
                this.thirdPerson = false;
                this.mounted = true;
            }
            else if (this.mounted) {
                this.mounted = false;
            }
            else {
                this.thirdPerson = !this.thirdPerson;
            }
        }
        this.interact ||= input.interact;
        this.honk ||= input.honk;
        this.lights ||= input.lights;
        this.pendingLookX += input.lookX;
        this.pendingLookY += input.lookY;
    }

    transform(form: TravelForm) {
        this.vehicle.transform(form);
    }

    move(motion: Participant.Motion) {
        let { source, tail, space, tick } = motion;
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
        const flipped = gardenPath(this, space, tick);
        if (flipped) {
            input = { ...input, strafe: -input.strafe, turn: -input.turn };
        }
        this.yaw -= (this.pendingLookX - remainingX) * (flipped ? -1 : 1);
        this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - this.pendingLookY + remainingY));
        this.pendingLookX = remainingX;
        this.pendingLookY = remainingY;

        const driver = this.driver;
        if (driver?.item.abilities?.rideable) {
            this.previousContacts = this.contacts;
            this.contacts = new Set();
            return;
        }
        if (driver?.item.abilities?.enabled.includes('Fly')) {
            const issue = this.vehicle.lift(driver, input.lift ?? 0, motion);
            if (issue) {
                this.hint(issue, tick);
            }
        }
        this.altitude = Math.max(0, this.altitude + this.impulse * step);
        this.impulse = this.altitude > 0 ? this.impulse - this.gravity * step : 0;
        if (driver) {
            attachCart(driver, space);
        }
        const from = driver?.box ?? this.pedestrian;
        const to = driver ? this.vehicle.drive(input, driver) : this.walk(input, motion);
        const { box, contacts, stopped } = sweep({
            from,
            to,
            driver,
            space: { ...space, altitude: this.altitude, walkingFrom: driver ? undefined : from }
        });
        updateFloor(this, space, box);
        if (driver) {
            this.vehicle.accept(driver, from, box);
            const report = driver.cart?.advance(from, space, step);
            if (report) {
                this.hint(report, tick);
            }
            this.yaw += box.yaw - from.yaw;
            if (stopped) {
                this.vehicle.impact(this, driver, tick);
            }
        }
        else {
            this.pedestrian = box;
        }
        this.previousContacts = this.contacts;
        this.contacts = contacts;
    }

    get eyes() {
        return { x: this.pedestrian.x, y: this.floor + this.altitude + eyeHeight, z: this.pedestrian.z };
    }

    interactWith(space: PlaySpace, tick: number) {
        this.inputVehicle = this.driver;
        this.interaction = undefined;
        if (!this.interact) {
            return;
        }
        if (this.held) {
            this.dropHeld(space, tick);
            return;
        }
        if (!this.driver) {
            this.interaction = nearestInteraction(this.eyes, this, space);
            return;
        }
        vehicleInteraction(this, space, tick);
    }
    private dropHeld(space: PlaySpace, tick: number) {
        if (!this.held) {
            return;
        }
        const target = this.held;
        const floor = space.terrain
            ? supportAt({ world: space.terrain, point: target.box, feet: this.floor, diving: space.diving })
            : 0;
        const spaceWithout = { ...space, floor, objects: space.objects.filter((other) => other !== target) };
        const drop = { altitude: 0, height: target.bounds.height, diving: space.diving };
        if (floor === undefined || blocked(target.box, spaceWithout, drop)) {
            this.hint('Move to a clear spot to drop it.', tick);
            return;
        }
        target.floor = floor;
        this.releaseHeld();
        target.altitude = 0;
    }
    releaseHeld() {
        const target = this.held;
        if (!target) {
            return;
        }
        target.heldBy = '';
        this.carrying = undefined;
    }

    leaveSeat(exit: WalkingPosition) {
        this.altitude = 0;
        this.impulse = 0;
        this.floor = exit.floor;
        this.pedestrian = exit.point;
        this.vehicle.stop();
        if (this.driver) {
            this.driver.delivered = undefined;
            this.driver.cart = undefined;
        }
        this.driver = undefined;
        this.thirdPerson = false;
        this.mounted = false;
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
        if (this.held || target.heldBy || target.carrier) {
            return;
        }
        if (target.item.abilities?.rideable && target.riderBlocked(target.box, space)) {
            this.hint('No room above the platform. Wait for a clear spot.', tick);
            return;
        }
        if (target.open) {
            this.hint('Close ' + target.item.name + ' before driving.', tick);
            return;
        }
        if (blocksTransition(target, space)) {
            this.hint('Ask others to move clear of ' + target.item.name + '.', tick);
            return;
        }
        this.vehicle.cancelTransform();
        this.driver = target;
        this.arrivalSubject = undefined;
        this.thirdPerson = !!target.item.abilities;
        this.yaw = target.driveYaw(target.box.yaw);
        this.pitch = 0;
    }

    hint(message: string, tick: number) {
        this.message = message;
        this.messageUntil = tick + 120;
    }

    view(space: PlaySpace, tick: number): Omit<PlayFrame, 'tick' | 'poses' | 'players' | 'sounds'> {
        this.promptTarget = this.spectating || this.held || this.driver
            ? undefined
            : nearestInteraction(this.eyes, this, space);
        if (
            this.arrivalSubject && (this.held || this.driver || this.spectating ||
                arrivalSubject(this, space, this.promptTarget) !== this.arrivalSubject)
        ) {
            this.arrivalSubject = undefined;
            this.thirdPerson = false;
        }
        return {
            camera: participantCamera(this, space, tick),
            occupied: this.driver?.item.id,
            speed: this.vehicle.speed,
            prompt: prompt(this, space),
            message: tick < this.messageUntil ? this.message : ''
        };
    }

    private walk(input: PlayInput, motion: Participant.Motion | undefined): Footprint {
        this.yaw -= input.turn * 2.4 * step;
        const speed = computeWalkingSpeed(this, motion);
        const distance = speed * step / Math.max(1, Math.hypot(input.move, input.strafe));
        return walkingFootprint({
            x: this.pedestrian.x + distance * (input.strafe * Math.cos(this.yaw) - input.move * Math.sin(this.yaw)),
            z: this.pedestrian.z - distance * (input.strafe * Math.sin(this.yaw) + input.move * Math.cos(this.yaw))
        });
    }
}
