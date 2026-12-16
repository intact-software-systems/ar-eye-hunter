import {
    Euler,
    Quaternion,
    Vector3
} from 'three';

import {
    activeGait,
    groundSpeed,
    type TravelForm
} from '../abilities/travel-design.ts';
import { BLOCK_SIZE } from '../drawing/extrusion.ts';
import { sampleAnimation } from '../parts/animation.ts';
import type { inputTriggers, ObjectRule } from '../rules/object-rule.ts';
import { computeWalkingSpeed, onRainbowBridge } from '../terrain/travel-surface.ts';
import { groundLevel, supportAt } from '../terrain/voxel-world.ts';
import type { Footprint } from '../world/footprint.ts';
import {
    computePrompt,
    nearestInteraction
} from './nearest-interaction.ts';
import { craneAction } from './physics/mobile-crane.ts';
import { sweep } from './physics/sweep.ts';
import { resolveLift, unloadCargo } from './physics/unload-cargo.ts';
import {
    blocked,
    blocksTransition,
    canAdvance,
    clearLanding,
    computeDistance,
    overlapsHeight,
    resolveExit,
    touchesSolid,
    walkingFootprint,
    type PlayObject,
    type PlaySpace,
    type WalkingPosition
} from './play-space.ts';
import type {
    PlayFrame,
    PlayInput,
    TickInput
} from './solo-play.ts';
import { eyeHeight, verticalFovDegrees } from './visibility.ts';

export const step = 1 / 60;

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
    thirdPerson = false;
    mounted = false;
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

    private targetHeight?: number;

    transform(form: TravelForm) {
        this.targetHeight = form === 'Wings' ? 4 : 0;
    }

    private lift(driver: PlayObject, manual: number, { space, tick }: Participant.Motion) {
        if (manual) {
            this.targetHeight = undefined;
        }
        const distance = this.targetHeight === undefined ? manual * 6 * step : this.targetHeight - driver.altitude;
        const rise = Math.max(-6 * step, Math.min(6 * step, distance));
        const previous = driver.altitude;
        driver.altitude = Math.min(256, Math.max(0, previous + rise));
        const crane = space.inventions && driver.mobileHooks.length > 0;
        if (
            driver.load || crane
                ? !clearLanding(driver, space)
                : this.targetHeight !== undefined && !canAdvance(driver.box, driver, space)
        ) {
            driver.altitude = previous;
            this.targetHeight = undefined;
            this.hint(
                driver.delivered
                    ? 'Move clear of the delivery.'
                    : driver.load
                    ? 'Make room for the load.'
                    : crane
                    ? 'Move clear before changing height.'
                    : 'Find a clear spot to change form.',
                tick
            );
            return;
        }
        if (driver.altitude === this.targetHeight) {
            this.targetHeight = undefined;
        }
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
        this.yaw -= this.pendingLookX - remainingX;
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
            this.lift(driver, input.lift ?? 0, motion);
        }
        this.altitude = Math.max(0, this.altitude + this.impulse * step);
        this.impulse = this.altitude > 0 ? this.impulse - this.gravity * step : 0;
        const from = driver?.box ?? this.pedestrian;
        const to = driver ? this.drive(input, driver) : this.walk(input, motion);
        const { box, contacts, stopped } = sweep({
            from,
            to,
            driver,
            space: { ...space, altitude: this.altitude, walkingFrom: driver ? undefined : from }
        });
        this.updateFloor(space, box);
        if (driver) {
            // Measure the accepted segment before an impact changes the sign of the speed.
            const design = driver.item.travelDesign;
            if ((design?.wheels || activeGait(driver.item)) && driver.altitude < .1) {
                driver.groundMetres += Math.sign(this.speed) * Math.hypot(box.x - from.x, box.z - from.z);
            }
            driver.box = box;
            if (driver.delivered && !touchesSolid(box, driver.delivered.box, true)) {
                driver.delivered = undefined;
            }
            this.yaw += box.yaw - from.yaw;
            if (stopped) {
                this.impact(driver, tick);
            }
        }
        else {
            this.pedestrian = box;
        }
        this.previousContacts = this.contacts;
        this.contacts = contacts;
    }

    private impact(driver: PlayObject, tick: number) {
        if (driver.material === 'Glass' && Math.abs(this.speed) > 6) {
            driver.broken = true;
            this.leaveSeat({ point: walkingFootprint(driver.box), floor: driver.floor });
            this.hint('Glass broke. Reset to repair it.', tick);
            return;
        }
        const enabled = driver.item.abilities?.enabled;
        const groundedFlyer = enabled?.includes('Fly') && driver.altitude < .1 && !enabled.includes('Drive');
        this.speed = groundedFlyer ? 0 : -this.speed * driver.physics.restitution || 0;
    }

    private updateFloor(space: PlaySpace, box: Footprint) {
        if (!this.driver && onRainbowBridge(box, space)) {
            return;
        }
        const driver = this.driver;
        if (space.terrain) {
            const floor = supportAt({
                world: space.terrain,
                point: box,
                feet: driver?.floor ?? this.floor,
                diving: !driver && space.diving
            });
            if (driver) {
                const level = floor ?? groundLevel(space.terrain, box);
                if (driver.altitude > 0) {
                    driver.altitude = Math.max(0, driver.floor + driver.altitude - level);
                }
                driver.floor = level;
            }
            else if (floor !== undefined) {
                this.floor = floor;
            }
        }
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
        const crane = craneAction(this.driver, space);
        if (crane?.perform) {
            this.speed = 0;
            this.hint(crane.perform(), tick);
            return;
        }
        if (this.driver.load) {
            const cargo = this.driver.load;
            if (this.driver.altitude < .1) {
                unloadCargo(cargo, this.driver, space);
            }
            this.hint(cargo.carrier ? 'Land in a clear spot to unload.' : 'Unloaded ' + cargo.item.name, tick);
            return;
        }
        const cargo = crane ? undefined : resolveLift(this.driver, space);
        if (cargo) {
            this.driver.load = cargo;
            cargo.carrier = this.driver;
            cargo.placementHeight = 0;
            this.speed = 0;
            this.hint('Carrying ' + cargo.item.name, tick);
            return;
        }
        if (this.driver.altitude > 0.3) {
            this.hint('Land before getting out.', tick);
            return;
        }
        const exit = resolveExit(this.driver, space);
        if (!exit) {
            this.hint(
                this.driver.item.abilities?.rideable
                    ? 'Wait for a clear spot to step off.'
                    : 'No space to exit. Drive to a clear spot.',
                tick
            );
            return;
        }
        this.leaveSeat(exit);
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
        target.heldBy = '';
        target.altitude = 0;
        this.carrying = undefined;
    }

    leaveSeat(exit: WalkingPosition) {
        this.altitude = 0;
        this.impulse = 0;
        this.floor = exit.floor;
        this.pedestrian = exit.point;
        this.targetHeight = undefined;
        if (this.driver) {
            this.driver.delivered = undefined;
        }
        this.driver = undefined;
        this.thirdPerson = false;
        this.mounted = false;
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
        this.targetHeight = undefined;
        this.driver = target;
        this.thirdPerson = !!target.item.abilities;
        this.yaw = target.driveYaw(target.box.yaw);
        this.pitch = 0;
    }

    hint(message: string, tick: number) {
        this.message = message;
        this.messageUntil = tick + 120;
    }

    private chaseDistance() {
        if (!this.thirdPerson) {
            return 0;
        }
        const driver = this.driver;
        if (driver) {
            const size = driver.travelSize ?? driver.box;
            const radius = Math.hypot(size.width, size.depth) / 2;
            const tangent = Math.tan(verticalFovDegrees * Math.PI / 360);
            const widthFit = radius / (Math.max(.25, this.aspect) * tangent * .9);
            return driver.item.abilities?.rideable
                ? Math.max(4, driver.bounds.height + 2, widthFit + radius)
                : Math.max(3, driver.bounds.height * 2 + 2, widthFit + radius);
        }
        return 4;
    }

    view(space: PlaySpace, tick: number): Omit<PlayFrame, 'tick' | 'poses' | 'players' | 'sounds'> {
        const { x, z } = this.driver?.box ?? this.pedestrian;
        const riding = this.driver?.item.abilities?.rideable;
        const y = this.driver && riding
            ? this.driver.deck + eyeHeight
            : this.driver
            ? this.driver.elevation + (this.driver.travelSize?.clearance ?? 0) + this.driver.bounds.height +
                (this.driver.load?.bounds.height ?? 0) + 0.35
            : this.eyes.y;
        const distance = this.chaseDistance();
        let offset = 0;
        for (let d = 0.1; d <= distance; d += 0.1) {
            const point = walkingFootprint({ x: x + Math.sin(this.yaw) * d, z: z + Math.cos(this.yaw) * d });
            if (
                space.objects.some((other) =>
                    other !== this.driver && !other.broken && !other.open && computeDistance(point, other.box) < 0.15 &&
                    overlapsHeight(other, y + d * 0.35 - 0.15, 0.3)
                )
            ) {
                break;
            }
            offset = d;
        }
        const camera = this.mounted && this.driver?.mount && this.driver.item.camera
            ? this.mountedView(this.driver, tick)
            : undefined;
        this.promptTarget = this.spectating || this.held || this.driver
            ? undefined
            : nearestInteraction(this.eyes, this, space);
        const tilt = riding && this.driver && offset
            ? Math.atan2(offset * .35 + (this.driver.bounds.height + eyeHeight) / 2, offset)
            : offset
            ? this.driver ? .45 : .10
            : 0;
        return {
            camera: camera ?? {
                x: x + Math.sin(this.yaw) * offset,
                z: z + Math.cos(this.yaw) * offset,
                y: y + offset * 0.35,
                yaw: this.yaw,
                pitch: this.pitch - tilt
            },
            occupied: this.driver?.item.id,
            speed: this.speed,
            prompt: this.prompt(space),
            message: tick < this.messageUntil ? this.message : ''
        };
    }

    private prompt(space: PlaySpace) {
        if (this.spectating) {
            return '';
        }
        if (this.held) {
            return 'Drop ' + this.held.item.name;
        }
        if (!this.driver) {
            return computePrompt(this.promptTarget);
        }
        const crane = craneAction(this.driver, space);
        if (crane?.prompt) {
            return crane.prompt;
        }
        if (this.driver.load) {
            return 'Unload ' + this.driver.load.item.name;
        }
        const cargo = crane ? undefined : resolveLift(this.driver, space);
        if (cargo) {
            return 'Lift ' + cargo.item.name;
        }
        return (this.driver.item.abilities?.rideable ? 'Step off ' : 'Exit ') + this.driver.item.name;
    }
    private mountedView(driver: PlayObject, tick: number) {
        const camera = driver.item.camera!;
        const radians = Math.PI / 180;
        const position = new Vector3().fromArray(driver.mount!);
        const orientation = new Quaternion().setFromEuler(
            new Euler(camera.pitch * radians, camera.yaw * radians, 0, 'YXZ')
        );
        for (const anchor of driver.cameraTracks) {
            const start = driver.animations.get(anchor.part.id);
            if (!anchor.part.clip || start === undefined) {
                continue;
            }
            const pose = sampleAnimation(anchor.part.clip, (tick - start) * step);
            const pivot = new Vector3().fromArray(anchor.pivot);
            const [x, y, z] = pose.rotation;
            const turn = new Quaternion().setFromEuler(new Euler(x * radians, y * radians, z * radians));
            position.sub(pivot).multiplyScalar(pose.scale).applyQuaternion(turn).add(pivot).addScaledVector(
                new Vector3(...pose.translation),
                BLOCK_SIZE * (driver.item.scale ?? 1)
            );
            orientation.premultiply(turn);
        }
        const parent = new Quaternion().setFromEuler(new Euler(0, driver.modelYaw(driver.box.yaw), 0));
        position.applyQuaternion(parent);
        const angles = new Euler().setFromQuaternion(orientation.premultiply(parent), 'YXZ');
        return {
            x: driver.box.x + position.x,
            z: driver.box.z + position.z,
            y: driver.elevation + (driver.travelSize?.clearance ?? 0) + position.y,
            yaw: angles.y,
            pitch: angles.x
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

    private drive(input: PlayInput, driver: PlayObject): Footprint {
        const limit = driver.flying ? driver.item.speed : groundSpeed(driver.item);
        const target = Math.max(-limit / 2, Math.min(limit, limit * input.move));
        const acceleration = (input.move === 0 ? 6 : this.speed * input.move < 0 ? 18 : 9) * driver.physics.grip /
            driver.physics.weight;
        this.speed += Math.sign(target - this.speed) * Math.min(Math.abs(target - this.speed), acceleration * step);
        const turn = Math.max(-1, Math.min(1, input.turn));
        const yaw = driver.box.yaw - 2 * step * turn * Math.sign(this.speed);
        const facing = driver.driveYaw(yaw);
        return {
            ...driver.box,
            yaw,
            x: driver.box.x - this.speed * step * Math.sin(facing),
            z: driver.box.z - this.speed * step * Math.cos(facing)
        };
    }
}
