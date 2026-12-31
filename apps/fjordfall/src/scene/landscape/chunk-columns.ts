import { baseLevel, type Terrain } from '../../terrain/landscapes.ts';
import { columnEdits, inside } from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';

// Include a one-column border so independently streamed chunks see the same four levels per corner.
const stride = 18;
const neighbours = [stride, -stride, 0, 1, -1];

export class ChunkColumns {
    private readonly world: Terrain;
    private readonly origin: GroundPoint;
    private readonly floating: boolean;
    private readonly levels = new Int16Array(stride * stride);
    private readonly edits: number[][] = [];
    private readonly slopes = new Float32Array(stride * stride);

    constructor(world: Terrain, origin: GroundPoint) {
        this.world = world;
        this.origin = origin;
        this.floating = world.landscape === 'Sky Islands';
        const dry = new Int16Array(stride * stride);
        for (let x = origin.x - 1; x <= origin.x + 16; x++) {
            for (let z = origin.z - 1; z <= origin.z + 16; z++) {
                const i = this.index(x, z);
                const level = baseLevel(world, x, z);
                this.levels[i] = level;
                this.edits[i] = columnEdits(world, x, z);
                dry[i] = inside(world, x, z) && !this.edits[i].length ? level : -256;
                if (x >= origin.x && z >= origin.z && !this.floating) {
                    const a = dry[i - 1], b = dry[i - stride], c = dry[i - stride - 1];
                    const low = Math.min(dry[i], a, b, c);
                    if (low >= 0 && Math.max(dry[i], a, b, c) === low + 1) {
                        this.slopes[i] = low + .5;
                    }
                }
            }
        }
    }

    private index(x: number, z: number) {
        return (x - this.origin.x + 1) * stride + z - this.origin.z + 1;
    }

    getSlopeHeight(x: number, z: number) {
        return this.slopes[this.index(x, z)];
    }

    resolveDryLevel(x: number, z: number) {
        const i = this.index(x, z);
        if (inside(this.world, x, z) && !this.edits[i].length && (this.floating || this.levels[i] >= 0)) {
            return this.levels[i];
        }
    }

    computeSurfaceHeight({ x, z }: GroundPoint) {
        const west = Math.floor(x), north = Math.floor(z);
        const level = this.levels[this.index(west, north)];
        const dx = x - west - .5, dz = z - north - .5;
        // In a fan around the cell centre the two active corner weights are
        // distances along the diagonals. Each sign selects one of the opposite corners.
        const southeast = dx + dz;
        const northeast = dx - dz;
        const a = southeast > 0 ? this.getSlopeHeight(west + 1, north + 1) : this.getSlopeHeight(west, north);
        const b = northeast > 0 ? this.getSlopeHeight(west + 1, north) : this.getSlopeHeight(west, north + 1);
        return level + Math.abs(southeast) * ((a || level) - level) + Math.abs(northeast) * ((b || level) - level);
    }

    computeColumn(x: number, z: number) {
        if (!inside(this.world, x, z)) {
            return [];
        }
        const center = this.index(x, z);
        const level = this.levels[center];
        const candidates = new Set<number>([level - 1, 0, -1]);
        for (const offset of neighbours) {
            const i = center + offset;
            const bottom = this.floating ? level - 6 : Math.max(-256, this.levels[i]);
            for (let y = bottom; y < level; y++) {
                candidates.add(y);
            }
            for (const y of this.edits[i]) {
                candidates.add(y);
                candidates.add(y - 1);
                candidates.add(y + 1);
            }
        }
        return candidates;
    }
}
