import type { PlayFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { residentFor } from '../../terrain/residents.ts';
import { columnEdits, terrainCell } from '../../terrain/voxel-world.ts';
import { SPAWN } from '../../world/cove.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import {
    computeFootprint,
    overlaps,
    type Footprint
} from '../../world/geometry/footprint.ts';

interface Site extends Footprint {
    readonly sightline: Footprint;
}
export class ResidentSite {
    readonly name;
    private readonly sites: Site[] = [];
    private readonly obstacles = new Map<string, Footprint>();
    constructor(world: FjordWorld) {
        const { terrain } = world;
        this.name = residentFor(terrain);
        if (!terrain || !this.name || world.game) {
            return;
        }
        // Pip needs room beside the kettle for the borrowed drawing. Wider acts need both edges in view.
        const first = terrain.seed % 2 ? 1 : -1;
        const columns = this.name === 'Pip' ? [first, -first] : [0, first, -first];
        for (const z of [1, -1]) {
            for (const x of columns) {
                if (clearApproach(terrain, x, z)) {
                    const sightline = {
                        x: x / 2,
                        z: (SPAWN.z + z) / 2,
                        width: .4,
                        depth: Math.hypot(x, SPAWN.z - z),
                        yaw: Math.atan2(-x, SPAWN.z - z)
                    };
                    this.sites.push({ x, z, width: 2, depth: 2, yaw: 0, sightline });
                }
            }
        }
        for (const item of world.objects) {
            this.obstacles.set(item.id, computeFootprint(item));
        }
    }

    resolveSite(poses: PlayFrame['poses']) {
        for (const site of this.sites) {
            if (!this.blocked(site, poses)) {
                return site;
            }
        }
    }

    private blocked(site: Site, poses: PlayFrame['poses']) {
        for (const pose of poses) {
            const box = this.obstacles.get(pose.id);
            if (!box) {
                continue;
            }
            const { x, z, yaw } = pose;
            if (Math.abs(x) > 2 + (box.width + box.depth) / 2) {
                continue;
            }
            const obstacle = { x, z, yaw, width: box.width, depth: box.depth };
            if (overlaps(site, obstacle) || overlaps(site.sightline, obstacle)) {
                return true;
            }
        }
        return false;
    }
}

function clearApproach(terrain: Terrain, centerX: number, start: number) {
    for (let z = start - 1; z < SPAWN.z; z++) {
        for (let x = centerX - 1; x <= centerX; x++) {
            const floor = terrainCell(terrain, { x, z, y: -1 });
            if (
                columnEdits(terrain, x, z).length || floor === 'Water' || floor === 'Air' ||
                terrainCell(terrain, { x, z, y: 0 }) !== 'Air'
            ) {
                return false;
            }
        }
    }
    return true;
}
