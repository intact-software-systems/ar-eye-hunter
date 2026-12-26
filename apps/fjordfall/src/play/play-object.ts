import { abilityRules } from '../abilities/ability.ts';
import { computeTravelSize } from '../abilities/travel/travel-parts.ts';
import { paintedWheelPair } from '../abilities/travel/vehicle-form.ts';
import {
    BLOCK_SIZE,
    blockCenter,
    computeSize,
    computeVolume
} from '../drawing/extrusion.ts';
import { fishProfile } from '../drawing/forms/fish-profile.ts';
import { animationRules } from '../parts/animation/animation-rules.ts';
import { TurnFollower } from '../parts/follow-turns.ts';
import type { ObjectPart } from '../parts/part-selection.ts';
import { supportAt } from '../terrain/voxel-world.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { computeFootprint, type Footprint } from '../world/geometry/footprint.ts';
import type { CompanionRoutine } from './companions/companion-routine.ts';
import type { Inspection } from './companions/inspection.ts';
import type { Cart } from './physics/cart.ts';
import { walkingFootprint } from './physics/collision.ts';
import type { Grip } from './physics/gripper.ts';
import type { Hoist } from './physics/hoist.ts';
import { materialFor, physicsFor } from './physics/material-physics.ts';
import { occupiedBounds, type OccupiedBounds } from './physics/occupied-bounds.ts';
import {
    gateLift,
    obstructed,
    type PlaySpace
} from './physics/play-space.ts';
import { transportTools } from './physics/transport-contact.ts';
import { resolveSwimHeading } from './swimming/resolve-swim-heading.ts';

export class PlayObject {
    readonly item: WorldObject;
    readonly submarine: boolean;
    turn?: TurnFollower;
    cart?: Cart;
    readonly abilityRules;
    readonly material;
    readonly physics;
    readonly mount?: number[];
    readonly cameraTracks: { part: ObjectPart; pivot: number[]; }[] = [];
    broken = false;
    readonly bounds: OccupiedBounds;
    readonly travelSize?: ReturnType<typeof computeTravelSize>;
    private readonly swimYawOffset: number;
    box: Footprint;
    open = false;
    lit = false;
    floor = 0;
    placementHeight: number;
    altitude = 0;
    heldBy = '';
    carrier?: PlayObject;
    grip?: Grip;
    settling = false;
    readonly tools: ReturnType<typeof transportTools>;
    readonly mobileHooks: ReturnType<typeof transportTools>;
    load?: PlayObject;
    hoist?: Hoist;
    delivered?: PlayObject;
    waypoint = 0;
    stopUntil = 0;
    postCar?: PlayObject;
    post?: CompanionRoutine['parcel'];
    routine?: CompanionRoutine;
    inspection?: Inspection;
    swimTicks = 0;
    readonly paintedTyres: boolean;
    groundMetres = 0;
    waterReturn?: Footprint;
    get flying() {
        return this.altitude >= .1 &&
            (!!this.item.abilities?.enabled.includes('Fly') ||
                !!(this.item.swim && this.item.travelDesign?.wings && !this.breach));
    }
    breach?: { readonly start: number; readonly altitude: number; pitch: number; };
    readonly animations = new Map<string, number>();
    flashTick = -Infinity;
    modelYaw(boxYaw: number) {
        return boxYaw - this.swimYawOffset;
    }
    driveYaw(boxYaw: number) {
        return this.modelYaw(boxYaw) + this.item.forward * Math.PI / 2;
    }
    get baseElevation() {
        return this.floor + this.placementHeight + this.altitude;
    }
    get elevation() {
        return this.baseElevation + (this.open ? gateLift : 0);
    }
    get deck() {
        return this.bottom + this.bounds.height + (this.travelSize?.clearance ?? 0);
    }
    riderBlocked(point: Footprint, space: PlaySpace) {
        const floor = space.terrain ? supportAt({ world: space.terrain, point, feet: this.floor }) : undefined;
        const elevation = this.deck + ((floor ?? this.floor) - this.floor);
        return obstructed({
            body: walkingFootprint(point),
            space,
            feet: elevation,
            height: 1.8,
            driving: false,
            platform: this
        });
    }
    get bottom() {
        return this.elevation + this.bounds.y - this.bounds.height / 2;
    }

    constructor(item: WorldObject, submarine = false) {
        this.submarine = submarine;
        this.paintedTyres = !!item.abilities?.enabled.includes('Drive') && !!paintedWheelPair(item);
        this.placementHeight = item.height ?? 0;
        this.abilityRules = abilityRules(item);
        this.item = {
            ...item,
            rules: [...structuredClone(item.rules), ...this.abilityRules, ...animationRules(item)]
        };
        const volume = computeVolume(item.sketch);
        if (item.travelDesign) {
            this.travelSize = computeTravelSize(computeSize(volume), item);
        }
        // Swim yaw points along local -X. Recognise the whole sketch before hiding any parts.
        const facesRight = !!item.swim && resolveSwimHeading(item, fishProfile(item.sketch, volume)) === 'Right';
        const footprint = computeFootprint(item, volume);
        this.swimYawOffset = facesRight ? Math.PI : 0;
        this.box = { ...footprint, yaw: footprint.yaw + this.swimYawOffset };
        this.material = materialFor(item);
        this.physics = physicsFor(item);
        const unit = BLOCK_SIZE * (item.scale ?? 1);
        if (item.camera) {
            const block = item.camera.block;
            const part = item.parts?.find((p) => p.blocks.includes(block));
            if (!part?.hidden) {
                this.mount = blockCenter(volume, block).map((value) => value * unit);
                const whole = item.parts?.find((track) => track.whole);
                for (const track of [part, whole]) {
                    if (track) {
                        this.cameraTracks.push({
                            part: track,
                            pivot: blockCenter(volume, track.pivot).map((value) => value * unit)
                        });
                    }
                }
            }
        }
        if (item.travelDesign?.wings) {
            this.turn = new TurnFollower(this.box.yaw);
        }
        for (const part of item.parts ?? []) {
            if (part.ability === 'Follow turns' && !part.hidden) {
                this.turn ??= new TurnFollower(this.box.yaw);
            }
            if (part.ability === 'Automatic') {
                this.animations.set(part.id, 0);
            }
            if (part.hidden) {
                for (const block of part.blocks) {
                    volume.cells[block] = 0;
                }
            }
        }
        const count = volume.cells.reduce((n, cell) => n + Number(!!cell), 0);
        if (!count) {
            this.broken = true;
        }
        this.tools = transportTools(item, volume);
        this.mobileHooks = this.tools.filter((tool) =>
            tool.clip.transport?.kind === 'Gripper' &&
            item.parts?.some((part) => part.id === tool.id && part.ability === 'Manual')
        );
        this.bounds = occupiedBounds({ ...volume, count: count || volume.count }, item.scale, facesRight);
    }
}
