import { defaults } from '../abilities/ability.ts';
import { extrude } from '../library/village/village-drawing.ts';
import type { Participant } from '../play/participant.ts';
import type { PlayObject } from '../play/play-object.ts';
import { groundLevel, terrainCell } from '../terrain/voxel-world.ts';
import { createObject, type FjordWorld, type GroundPoint, type WorldObject } from '../world/fjord-world.ts';
import { GiantAwakening, sleepingFaceDrawing } from './creative/sleeping-giant.ts';

import { findWonder } from './village-invitations.ts';

export function villageLandmarks(world: FjordWorld): WorldObject[] {
    function drawing(
        id: string,
        name: string,
        { x, z, rows, depth = 4 }: GroundPoint & { readonly rows: readonly string[]; readonly depth?: number; }
    ): WorldObject {
        return { ...createObject(world, id, { x, z }), name, sketch: extrude(rows, depth), solid: false };
    }
    return [
        {
            ...drawing('owl-tree', 'Spruce', {
                x: -4,
                z: -4.3,
                rows: [
                    '   9',
                    '  999',
                    '  999',
                    ' 99999',
                    '  999',
                    ' 99999',
                    '9999999',
                    ' 99999',
                    '9999999',
                    '   B',
                    '   B',
                    '   B'
                ]
            }),
            scale: 2
        },
        {
            ...drawing('tree-owl', 'Little owl', { x: -4, z: -4, rows: ['7   7', '77777', '71717', ' 757 ', ' 777 '] }),
            height: 2.4
        },
        { ...sleepingFaceDrawing(world), x: 3.5, z: -7, scale: .65 },
        {
            ...drawing('market-bell', 'Market bell', { x: 3, z: -4, rows: ['  7', ' 777', ' 777', '77777', '  2'] }),
            abilities: { ...defaults, enabled: ['Play sound'], sound: 'Bell' }
        },
        drawing('lost-hare', 'Mountain hare', { x: -7, z: -8, rows: ['1  1', '1  1', '1111', '1717', '1111', ' 11 '] }),
        ...[0, 1, 2].map((i) =>
            drawing('trail-' + i, 'Hare tracks', { x: -2 - i * 1.6, z: -5 - i, rows: ['B B'], depth: 2 })
        )
    ];
}

function dry(world: FjordWorld, point: GroundPoint, y: number) {
    const terrain = world.terrain;
    if (!terrain) {
        return false;
    }
    const floor = groundLevel(terrain, point);
    return floor > -256 && Math.abs(y - floor) < .1 &&
        terrainCell(terrain, { x: Math.floor(point.x), y: floor - 1, z: Math.floor(point.z) }) !== 'Water';
}
function follow(actor: PlayObject, point: GroundPoint, y: number) {
    actor.box = { ...actor.box, x: point.x, z: point.z };
    actor.altitude = y - actor.floor - actor.placementHeight;
}
export class VillageAdventures {
    readonly music: GiantAwakening;
    private readonly discoveries = new Set<string>();
    private awake = false;
    private crossed = false;
    private bank = false;
    private approached = false;
    private seenTree = false;
    private rescued = false;
    private carrying = false;
    private found = false;
    private returned = false;
    private readonly world: FjordWorld;
    private readonly objects: ReadonlyMap<string, PlayObject>;
    constructor(world: FjordWorld, objects: ReadonlyMap<string, PlayObject>) {
        this.world = world;
        this.objects = objects;
        this.music = new GiantAwakening(objects);
    }
    advance(player: Participant, tick: number, swimmerId?: string) {
        const point = player.driver?.box ?? player.pedestrian;
        const y = player.driver?.elevation ?? player.floor + player.altitude;
        const near = (goal: GroundPoint, radius: number) => Math.hypot(point.x - goal.x, point.z - goal.z) <= radius;
        this.music.advance(tick);
        if (!this.awake && this.music.awake) {
            this.awake = true;
            return 'The giant is awake!';
        }
        const swimmer = swimmerId && this.objects.get(swimmerId);
        if (swimmer && swimmer.item.swim && !swimmer.broken) {
            return this.discover(swimmer.box, swimmer.elevation);
        }
        return this.visitOwl(point, y, near) ?? this.visitHare(point, y, near) ?? this.visitMarket(point, y, near) ??
            this.discover(point, y);
    }
    private discover(point: GroundPoint, y: number) {
        for (const id of ['cliff-star', 'tide-garden']) {
            const goal = this.objects.get(id);
            if (goal && !this.discoveries.has(id) && findWonder(goal, point, y)) {
                this.discoveries.add(id);
                goal.lit = true;
                return id === 'cliff-star' ? 'You found the cliff glint!' : 'You found the tide garden!';
            }
        }
    }
    private visitOwl(point: GroundPoint, y: number, near: (goal: GroundPoint, radius: number) => boolean) {
        const owl = this.objects.get('tree-owl');
        if (!this.rescued && owl && !owl.broken && !owl.heldBy && !owl.carrier) {
            if (!this.carrying && near(owl.box, 1.45) && Math.abs(y - owl.elevation) < 1) {
                if (dry(this.world, owl.box, owl.elevation)) {
                    this.rescued = true;
                    owl.lit = true;
                    return 'Owl safe on the ground!';
                }
                if (!owl.item.solid) {
                    this.carrying = true;
                    return 'Owl aboard · land on dry ground';
                }
            }
            if (this.carrying) {
                const landed = dry(this.world, point, y);
                follow(owl, point, y + (landed ? .2 : 1.6));
                if (landed) {
                    this.rescued = true;
                    owl.lit = true;
                    return 'Owl safe on the ground!';
                }
            }
            else if (!this.seenTree && near(owl.box, 3.5)) {
                this.seenTree = true;
                return 'A friend is stuck up the tree!';
            }
        }
    }
    private visitHare(point: GroundPoint, y: number, near: (goal: GroundPoint, radius: number) => boolean) {
        const hare = this.objects.get('lost-hare');
        const home = this.objects.get('workshop');
        if (
            hare && home && !home.broken && !hare.item.solid && !hare.broken && !hare.heldBy && !hare.carrier &&
            !this.returned
        ) {
            if (!this.found && near(hare.box, 1.8) && y >= hare.elevation - .9 && y - hare.elevation < 5) {
                this.found = true;
                return 'Lost hare · take me to the workshop';
            }
            if (this.found) {
                follow(hare, point, y + .55);
                if (near(home.box, 3) && dry(this.world, point, y)) {
                    this.returned = true;
                    hare.lit = true;
                    return 'Hare home at the workshop!';
                }
            }
        }
    }
    private visitMarket(point: GroundPoint, y: number, near: (goal: GroundPoint, radius: number) => boolean) {
        const market = this.objects.get('market');
        if (!this.crossed && market && !market.broken) {
            if (!this.bank && point.z >= 4 && dry(this.world, point, y)) {
                this.approached = true;
            }
            if (!this.bank && point.z >= 2 && point.z <= 4 && Math.abs(point.x) < 3 && dry(this.world, point, y)) {
                this.bank = true;
                return 'The street is flooded · reach the market';
            }
            if ((this.bank || this.approached) && point.z < -2 && near(market.box, 2.5) && dry(this.world, point, y)) {
                this.crossed = true;
                market.lit = true;
                return 'Across the water · market open!';
            }
        }
    }
}
