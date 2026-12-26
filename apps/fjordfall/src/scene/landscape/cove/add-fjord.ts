import { COVE_GROUND, coveWaterLevel } from '../../../world/cove.ts';
import type { LandscapeBlocks } from '../landscape-blocks.ts';

interface Pine {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly height: number;
}

const needles = [0x144444, 0x1d5142, 0x326442, 0x567c44];
const stone = [0x686878, 0x827b7c, 0x5e6574, 0x6d747f];

export function addFjord(blocks: LandscapeBlocks, random: () => number): void {
    // Sink the old opaque surface below the playable depth, keeping the banks grounded from below.
    blocks.add([0, coveWaterLevel - 8.2, 0], [220, .4, 220], 0x238399);
    const [near, , far] = COVE_GROUND;
    for (const z of [near.minZ + 1, far.maxZ - 1]) {
        blocks.add([0, coveWaterLevel - 4, z], [near.maxX - near.minX + 10, 8.2, 2], 0x266578);
    }
    for (let i = 0; i < 570; i++) {
        const x = random() * 92 - 46;
        const z = random() * 90 - 58;
        const width = 0.35 + random() * 2, depth = 0.09 + random() * 0.23;
        if (Math.abs(x) - width / 2 > near.maxX || z - depth / 2 > near.minZ || z + depth / 2 < far.maxZ) {
            blocks.add([x, -3.45, z], [width, 0.06, depth], i % 9 ? 0x429da7 : 0xa1d7d8);
        }
    }
    addMountains(blocks, random);
    for (const side of [-1, 1]) {
        for (let z = -49; z < 27; z += 2.3) {
            const x = side * (22 + random() * 3);
            const y = 1 + random() * 3;
            if (z < -6 && z > -22) {
                continue;
            }
            blocks.add([x, y / 2 - 2, z], [7, y + 4, 2.3], stone[Math.floor(random() * 4)]);
            blocks.add([x, y + 0.12, z], [7, 0.24, 2.3], 0x8d9e50);
            addPine(blocks, { x, y, z, height: 3 + random() * 7 });
        }
        for (let x = -18; x <= 18; x += 3) {
            const z = side === 1 ? 22 : -47;
            blocks.add([x, -1.7, z], [3, 3.9, 7], 0x727955);
            addPine(blocks, { x, y: 0, z, height: 3 + random() * 6 });
        }
    }
    addFalls(blocks, random);
}

function addMountains(blocks: LandscapeBlocks, random: () => number): void {
    for (let i = 0; i < 138; i++) {
        const angle = i * Math.PI / 69;
        const ridge = 0.5 + 0.5 * Math.sin(angle * 7);
        const height = 18 + ridge * 19 + random() * 14;
        const radius = 77 + random() * 7;
        const x = radius * Math.cos(angle);
        const z = radius * Math.sin(angle) - 10;
        for (let tier = 0; tier < 5; tier++) {
            const size = 17 - tier * 3;
            const top = height * (0.64 + tier * 0.09);
            blocks.add([x, top / 2 - 2, z], [size, top + 4, size], stone[(i + tier) % 4]);
            if (top > 29) {
                blocks.add([x, top, z], [size + 0.2, 1.6, size + 0.2], 0xf1f6ff);
            }
        }
        const ledge = 3 + Math.floor(4 + 4 * Math.sin(angle * 11)) + random() * 7;
        const edgeX = x * 0.68;
        const edgeZ = z * 0.68;
        blocks.add([edgeX, ledge / 2 - 2, edgeZ], [6, ledge + 4, 6], stone[i % 4]);
        blocks.add([edgeX, ledge, edgeZ], [6.1, 0.71, 6.1], 0x536b44);
        addPine(blocks, { x: edgeX, y: ledge, z: edgeZ, height: 3 + random() * 7 });
    }
}

function addPine(blocks: LandscapeBlocks, pine: Pine): void {
    const { x, y, z, height } = pine;
    const unit = height / 10;
    blocks.add([x, y + height * 0.41, z], [unit * 0.64, height * 0.83, unit * 0.64], 0x5d3a26);
    for (let tier = 0; tier < 4; tier++) {
        const level = y + unit * (3 + tier * 1.86);
        const width = unit * (3.9 - 0.85 * tier);
        const depth = width * 0.55;
        blocks.add([x, level, z], [width, unit, depth], needles[tier]);
        blocks.add([x, level + unit * 0.12, z], [depth, unit, width], needles[tier]);
        blocks.add([x, level + unit, z], [depth, unit, depth], needles[tier]);
    }
}

function addFalls(blocks: LandscapeBlocks, random: () => number): void {
    for (let i = 0; i < 15; i++) {
        const height = i < 5 ? 1 + i * 2 + random() * 3 : 17 + Math.abs(7 - i) * 1.5 + random() * 3;
        const x = 20.5 + i * 1.5;
        const z = -40 + Math.abs(7 - i) * 0.65;
        blocks.add([x, height / 2 - 2, z], [1.5, height + 4, 7], stone[i % 4]);
        blocks.add([x, height, z], [1.55, 0.55, 7.1], 0x728749);
        addPine(blocks, { x, y: height, z, height: 4 + random() * 5 });
    }
    for (let i = 0; i < 16; i++) {
        const x = 27.5 + i * 0.48;
        const z = -34 + random();
        const height = 20 + random();
        blocks.add([x, height / 2 - 3.5, z], [0.51, height, 1.4], i % 3 ? 0x87d6ea : 0xdbf6ff);
        blocks.add([x, height - 3.5, z - 2.4], [0.51, 0.75, 5.8], 0xbaf3ff);
        for (let j = 0; j < 5; j++) {
            const size = 0.55 + random() * 1.6;
            blocks.add([x + random() * 2 - 1, -3.2 + random(), z + random() * 3], [size, size, size], 0xc9ecf6);
        }
    }
}
