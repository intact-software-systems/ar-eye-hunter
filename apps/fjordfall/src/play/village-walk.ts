import { AREA, BLOCK_SIZE, computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import { terrainCell } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { computeFootprint, overlaps, projectedRadius, type Footprint } from '../world/geometry/footprint.ts';
import type { PlayObject } from './play-object.ts';
import type { PlayFrame } from './solo-play.ts';

const home = { x: 0, z: 5 };
const radius = .4;

interface Crossing {
    readonly route?: { deck: WorldObject; lane: number; top: number; exit: GroundPoint; corridor: Footprint[]; };
    readonly hint: string;
}

function levelSurface(deck: WorldObject, lane: number, volume: ReturnType<typeof computeVolume>) {
    if (deck.villageUse && deck.villageUse !== 'Crossing') {
        return;
    }
    if (
        !deck.solid || deck.abilities?.enabled.includes('Spin') || deck.height ||
        deck.parts?.some((part) => part.hidden || part.clip)
    ) {
        return;
    }
    const box = computeFootprint(deck, volume);
    const unit = BLOCK_SIZE * (deck.scale ?? 1);
    const top = (volume.maxRow - volume.minRow + 1) * unit;
    if (
        top > .3 || Math.abs(box.z - 1) + 1 > projectedRadius(box, Math.PI / 2) + 1e-6 ||
        Math.abs(box.x - lane) + radius > projectedRadius(box, 0) + 1e-6
    ) {
        return;
    }
    const corridor = { x: lane, z: 1, width: radius * 2, depth: 2, yaw: 0 };
    const sin = Math.sin(box.yaw), cos = Math.cos(box.yaw);
    // Check every block under the swept footprint, including partial blocks at each edge.
    for (let z = volume.minZ; z <= volume.maxZ; z++) {
        for (let x = volume.minX; x <= volume.maxX; x++) {
            const block = z * AREA + volume.minRow * GRID_SIZE + x;
            if (volume.cells[block]) {
                continue;
            }
            const dx = (x - (volume.minX + volume.maxX) / 2) * unit;
            const dz = (z - (volume.minZ + volume.maxZ) / 2) * unit;
            if (
                overlaps(corridor, {
                    x: box.x + cos * dx + sin * dz,
                    z: box.z + cos * dz - sin * dx,
                    yaw: 0,
                    width: unit,
                    depth: unit
                })
            ) {
                return;
            }
        }
    }
    return top;
}

function clearBank(world: FjordWorld, bank: Footprint, deck: WorldObject) {
    if (!world.terrain) {
        return false;
    }
    for (let x = Math.floor(bank.x - bank.width / 2); x < bank.x + bank.width / 2; x++) {
        for (let z = Math.floor(bank.z - bank.depth / 2); z < bank.z + bank.depth / 2; z++) {
            const cell = terrainCell(world.terrain, { x, z, y: -1 });
            if (cell === 'Water' || cell === 'Air' || terrainCell(world.terrain, { x, z, y: 0 }) !== 'Air') {
                return false;
            }
        }
    }
    return !world.objects.some((item) =>
        item !== deck && item.solid && (item.height ?? 0) <= 1 && overlaps(bank, computeFootprint(item))
    );
}

function bend(lane: number, end: GroundPoint, direction: number): Footprint {
    return {
        x: (lane + end.x) / 2,
        z: end.z + direction * .5,
        width: Math.abs(lane - end.x) + 2 * radius,
        depth: 1 + 2 * radius,
        yaw: 0
    };
}

export function villageCrossing(world: FjordWorld): Crossing {
    const market = world.objects.find((item) => item.id === 'market');
    if (!market || market.z > -2.5 || market.z < -6 || Math.abs(market.x) > 1.5) {
        return { hint: 'Put the market on the far path.' };
    }
    const exit = { x: market.x, z: market.z + 1 };
    // Try the short path first. Painted road on either bank breaks the tie between equal detours.
    function paving(lane: number) {
        let cells = 0;
        for (let z = Math.ceil(exit.z); z <= home.z; z++) {
            if (world.terrain?.edits[[lane, -1, z].join(',')] === 'Road') {
                cells++;
            }
        }
        return cells;
    }
    const lanes = paving(1) > paving(-1) ? [0, 1, -1] : [0, -1, 1];
    let hint = 'Cover the water between the two wooden banks with a wide, flat drawing.';
    for (const deck of world.objects) {
        if (Math.abs(deck.z - 1) > 1 || Math.abs(deck.x) > 2) {
            continue;
        }
        const volume = computeVolume(deck.sketch);
        for (const lane of lanes) {
            const top = levelSurface(deck, lane, volume);
            if (!top) {
                continue;
            }
            const approach = { x: lane, z: 3.2, width: .8, depth: 2.4, yaw: 0 };
            const landing = { x: lane, z: (exit.z + .6) / 2, width: .8, depth: -.6 - exit.z, yaw: 0 };
            const corridor = [bend(lane, home, -1), approach, landing, bend(lane, exit, 1)];
            if (!corridor.every((bank) => clearBank(world, bank, deck))) {
                hint = 'Clear a path to both ends of the drawing.';
                continue;
            }
            corridor.push({ x: lane, z: 1, width: .8, depth: 2, yaw: 0 });
            return { route: { deck, lane, top, exit, corridor }, hint: 'The basket can reach the market.' };
        }
    }
    return { hint };
}

export class VillageWalk {
    private readonly crossing: Crossing;
    private start?: number;
    private delivered = false;
    private readonly obstacles = new Map<string, Footprint>();

    constructor(world: FjordWorld) {
        this.crossing = villageCrossing(world);
        for (const item of world.objects) {
            if (item.solid && item !== this.crossing.route?.deck) {
                this.obstacles.set(item.id, computeFootprint(item));
            }
        }
    }
    advance(tick: number, poses?: PlayFrame['poses']) {
        const route = this.crossing.route;
        if (!route) {
            return { ...home, y: 0, delivered: false };
        }
        const { deck, lane, top, exit } = route;
        if (this.delivered) {
            return { ...exit, y: 0, delivered: true };
        }
        const pose = poses?.find((item) => item.id === deck.id);
        if (
            poses && (!pose || pose.x !== deck.x || pose.z !== deck.z || pose.y !== 0 || pose.rx || pose.rz ||
                Math.abs(pose.yaw - deck.turns * Math.PI / 2) > .001 ||
                poses.some((other) => {
                    const box = this.obstacles.get(other.id);
                    if (!box || other.y > 1) {
                        return false;
                    }
                    return route.corridor.some((section) => overlaps(section, { ...box, ...other }));
                }))
        ) {
            this.start = undefined;
            return { ...home, y: 0, delivered: false };
        }
        this.start ??= tick;
        const distance = Math.max(0, (tick - this.start - 45) / 32);
        const z = Math.max(exit.z, home.z - distance);
        const x = z > 4 ? lane * distance : z < exit.z + 1 ? lane + (exit.x - lane) * (exit.z + 1 - z) : lane;
        this.delivered = z === exit.z;
        return { x, z, y: z >= -.4 && z <= 2.4 ? top : 0, delivered: this.delivered };
    }
}

// The basket needs 0.4 m either side of its line. Sampling at 0.15 m leaves
// room for the explorer's 0.32 m radius everywhere between adjacent lines.
export function walkingDeck(world: FjordWorld, objects: ReadonlyMap<string, PlayObject>) {
    const route = villageCrossing(world).route;
    if (!route) {
        return;
    }
    const { deck, lane, top } = route;
    const body = objects.get(deck.id);
    if (!body) {
        return;
    }
    const volume = computeVolume(deck.sketch);
    function edge(direction: number) {
        let x = lane;
        while (Math.abs(x) < 2 && levelSurface(deck, x + .15 * direction, volume)) {
            x += .15 * direction;
        }
        return x;
    }
    const left = edge(-1), right = edge(1);
    const half = projectedRadius(body.box, Math.PI / 2);
    return { body, top, left, right, front: deck.z + half + .32, back: deck.z - half - .32 };
}

export function supportedDeck(point: GroundPoint, deck: ReturnType<typeof walkingDeck>) {
    if (
        !deck || point.z < deck.back || point.z > deck.front || point.x < deck.left - .075 ||
        point.x > deck.right + .075
    ) {
        return;
    }
    const { body } = deck;
    if (
        !body.breach && !body.open && !body.broken && !body.heldBy && !body.carrier && body.elevation === 0 &&
        body.box.x === body.item.x && body.box.z === body.item.z &&
        Math.abs(body.box.yaw - body.item.turns * Math.PI / 2) < .001
    ) {
        return deck;
    }
}
