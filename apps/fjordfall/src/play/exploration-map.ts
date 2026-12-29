import type { TerrainMaterial } from '../terrain/landscapes.ts';
import { hasShellBank, shellBank } from '../terrain/shell-bank.ts';
import { groundLevel, terrainCell } from '../terrain/voxel-world.ts';
import { COVE_GROUND, SPAWN } from '../world/cove.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { canSwimNearby, withinSwimReach } from './session/swim-near.ts';
import { travelHeading, type PlayFrame } from './solo-play.ts';
import type { SwimmerView } from './swimming/swimmer-view.ts';

export interface Waypoint extends GroundPoint {
    readonly name: string;
    readonly object?: string;
    readonly pin?: string;
}
interface MapPosition extends GroundPoint {
    readonly y: number;
}
interface Location extends GroundPoint {
    readonly y?: number;
    readonly id: string;
}
export interface Bearing extends GroundPoint {
    readonly y?: number;
    readonly yaw: number;
}
export interface MapArea extends GroundPoint {
    readonly span: number;
}

export function observer(
    frame: PlayFrame,
    walk: MapPosition | undefined,
    view: SwimmerView | 'Fly' | undefined
): Bearing {
    const { camera } = frame;
    const id = view && view !== 'Fly' ? view.id : frame.occupied;
    const tracked = id ? frame.poses.find((p) => p.id === id) : undefined;
    // A chase camera can be high above the walker. Free flight follows the lens itself.
    const position = tracked ?? (view ? camera : walk);
    const { x, z } = position ?? camera;
    return { x, z, y: position?.y, yaw: travelHeading(camera) };
}

export function mapArea(world: FjordWorld, center: GroundPoint, near: boolean): MapArea {
    const size = world.terrain?.size ?? 60;
    const span = near ? Math.min(48, size / 2) : size;
    const start = (value: number, low: number) => Math.max(low, Math.min(low + size - span, value - span / 2));
    return { x: start(center.x, -size / 2), z: start(center.z, world.terrain ? -size / 2 : COVE_GROUND[2].minZ), span };
}
export function mapPosition(area: MapArea, point: GroundPoint) {
    return { u: (point.x - area.x) / area.span, v: (point.z - area.z) / area.span };
}
export function pointOnMap(area: MapArea, { u, v }: { u: number; v: number; }) {
    const offset = (value: number) => Math.max(0, Math.min(area.span - .01, value * area.span));
    return { x: area.x + offset(u), z: area.z + offset(v) };
}
export function mapSurface(world: FjordWorld, point: GroundPoint): TerrainMaterial {
    const { terrain } = world;
    if (terrain) {
        const y = groundLevel(terrain, point) - 1;
        return terrainCell(terrain, { x: Math.floor(point.x), z: Math.floor(point.z), y });
    }
    const bank = COVE_GROUND.find((b) =>
        point.x >= b.minX && point.x < b.maxX && point.z >= b.minZ && point.z < b.maxZ
    );
    if (!bank) {
        return 'Water';
    }
    if (bank === COVE_GROUND[1]) {
        return 'Wood';
    }
    return Math.abs(point.x) < 3 ? 'Road' : 'Grass';
}

export function heightAboveTreetop(world: FjordWorld, item: WorldObject) {
    if (item.abilities?.enabled.includes('Fly') && mapSurface(world, item) === 'Leaves') {
        return item.height ?? 0;
    }
}

interface MapFeatures {
    readonly spawn: GroundPoint;
    readonly showShellBank: boolean;
}

export function distanceLabel(from: GroundPoint, to: GroundPoint) {
    // Round outwards so a spot just outside a given radius never appears to be within it.
    const metres = Math.hypot(to.x - from.x, to.z - from.z);
    return Math.ceil(metres * 10) / 10 + ' m';
}

export function placementLandmarks(world: FjordWorld) {
    const visible = !world.game && hasShellBank(world.terrain, world.objects.map((item) => ({ item })));
    return fixedLandmarks(world, visible);
}

function fixedLandmarks(world: FjordWorld, showShellBank: boolean) {
    const places: Waypoint[] = [];
    if (showShellBank) {
        places.push({ name: 'Big rock by the shell', ...shellBank });
    }
    if (!world.terrain) {
        places.push({ name: 'Bridge', x: 0, z: -14 }, { name: 'Far bank', x: 0, z: -30 });
        return places;
    }
    if (world.terrain.landscape !== 'Archipelago') {
        return places;
    }
    const dock = { name: 'Dock', x: 17.5, z: 37.5 };
    if (mapSurface(world, dock) === 'Wood') {
        places.push(dock);
    }
    if (world.terrain.edits['9,6,14'] === 'Rock' && world.terrain.edits['6,1,16'] === 'Wood') {
        places.push({ name: 'Cabin', x: 9.5, z: 17.5 });
    }
    return places;
}

export function landmarks(world: FjordWorld, poses: readonly Location[], features?: MapFeatures) {
    const spawn = features?.spawn ?? SPAWN;
    const places: Waypoint[] = [
        { name: 'Spawn', x: spawn.x, z: spawn.z },
        ...fixedLandmarks(world, features?.showShellBank ?? false)
    ];
    for (const object of world.objects) {
        const pose = poses.find((p) => p.id === object.id);
        if (!pose) {
            continue;
        }
        let name = object.name;
        let number = 2;
        while (places.some((p) => p.name === name)) {
            name = object.name + ' · ' + number++;
        }
        places.push({ name, x: pose.x, z: pose.z, object: object.id });
    }
    return places;
}

const directions = ['Ahead', 'Ahead right', 'Right', 'Behind right', 'Behind', 'Behind left', 'Left', 'Ahead left'];

interface NavigationTarget extends Waypoint {
    readonly swamNearby?: boolean;
}

interface Navigate {
    readonly from: Bearing;
    readonly target: NavigationTarget;
    readonly poses: readonly Location[];
    readonly view?: SwimmerView | 'Fly';
}

export function navigate({ from, target, poses, view }: Navigate) {
    const current = target.object ? poses.find((p) => p.id === target.object) : target;
    const label = target.name + ' · ';
    if (!current) {
        return label + 'Unavailable';
    }
    const dx = current.x - from.x, dz = current.z - from.z;
    const distance = Math.hypot(dx, dz);
    // A ground pin has no altitude. For moving toys report height only outside reach.
    const rise = 'y' in current && current.y !== undefined && from.y !== undefined ? current.y - from.y : 0;
    const metres = Math.round(Math.abs(rise));
    const vertical = Math.abs(rise) < 2 ? '' : rise > 0 ? '↑ ' + metres + ' m above' : '↓ ' + metres + ' m below';
    if (distance <= 1.5) {
        return label + (vertical || 'Arrived');
    }
    const nearby = !target.object && canSwimNearby(view) && withinSwimReach(from, target);
    if (nearby && target.swamNearby) {
        return label + 'Arrived nearby · ' + Math.round(distance) + ' m';
    }
    const angle = Math.atan2(dx, -dz) + from.yaw;
    const sector = Math.round(angle * 4 / Math.PI);
    return label + (nearby ? 'Nearby · ' : '') + directions[(sector % 8 + 8) % 8] + ' · ' + Math.round(distance) +
        ' m' +
        (vertical ? ' · ' + vertical : '');
}
export interface MapSnapshot {
    readonly here: Bearing;
    readonly places: readonly Waypoint[];
}
export class Navigation {
    spawn: GroundPoint = SPAWN;
    target?: NavigationTarget;
    private here?: Bearing;
    private poses: PlayFrame['poses'] = [];
    private showShellBank = false;
    update(frame: PlayFrame, walk: MapPosition | undefined, view: SwimmerView | 'Fly' | undefined) {
        this.here = observer(frame, walk, view);
        this.poses = frame.poses;
        this.showShellBank = 'shellBank' in frame && frame.shellBank === true;
        if (this.target) {
            return navigate({ from: this.here, target: this.target, poses: frame.poses, view });
        }
    }
    snapshot(world: FjordWorld): MapSnapshot | undefined {
        if (!this.here) {
            return;
        }
        const places = landmarks(world, this.poses, { spawn: this.spawn, showShellBank: this.showShellBank });
        return { here: this.here, places };
    }
}
